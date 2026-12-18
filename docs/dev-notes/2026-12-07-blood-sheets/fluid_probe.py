# Feasibility probe: does a small Mantaflow burst give ragged sheets worth baking to a flipbook?
import bpy, sys, math, os
ROOT = sys.argv[sys.argv.index('--') + 1]
RES = int(sys.argv[sys.argv.index('--') + 2])
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.frame_start, sc.frame_end = 1, 36
sc.render.fps = 30
bpy.ops.mesh.primitive_cube_add(size=4, location=(0, 0, 1.2))
dom = bpy.context.object; dom.name = 'domain'
m = dom.modifiers.new('Fluid', 'FLUID'); m.fluid_type = 'DOMAIN'
d = m.domain_settings
d.domain_type = 'LIQUID'; d.resolution_max = RES
d.use_mesh = True; d.mesh_scale = 2; d.mesh_particle_radius = 1.6
d.cache_type = 'ALL'; d.cache_directory = ROOT + '/cache'
d.cache_frame_start, d.cache_frame_end = 1, 36
for s in ('front', 'back', 'left', 'right', 'top', 'bottom'):
    setattr(d, 'use_collision_border_' + s, False)
d.flip_ratio = 0.97; d.time_scale = 0.6
# a wound-sized source: a flattened blob thrown up and out, spreading along its normals, plus two side slugs
srcs = [((0, 0, 0), (0.28, 0.28, 0.16), (2.5, 0, 7.5), 3.2),
        ((0.15, 0.1, 0.1), (0.14, 0.14, 0.14), (5.5, 1.5, 5.0), 1.5),
        ((-0.1, -0.12, 0.05), (0.12, 0.12, 0.12), (0.5, -1.5, 9.0), 1.2)]
for i, (loc, scl, vel, vn) in enumerate(srcs):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1, location=loc, segments=24, ring_count=12)
    o = bpy.context.object; o.scale = scl; o.name = f'src{i}'
    fm = o.modifiers.new('Fluid', 'FLUID'); fm.fluid_type = 'FLOW'
    f = fm.flow_settings
    f.flow_type = 'LIQUID'; f.flow_behavior = 'GEOMETRY'
    f.use_initial_velocity = True; f.velocity_coord = vel; f.velocity_normal = vn; f.velocity_random = 1.5
    o.hide_render = True
bpy.context.view_layer.objects.active = dom
for o in bpy.data.objects: o.select_set(o is dom)
bpy.ops.fluid.bake_all()
# look: glossy red, one key light, transparent film, side-on orthographic camera
mat = bpy.data.materials.new('blood'); mat.use_nodes = True
b = mat.node_tree.nodes['Principled BSDF']
b.inputs['Base Color'].default_value = (0.35, 0.005, 0.01, 1); b.inputs['Roughness'].default_value = 0.12
dom.data.materials.append(mat)
bpy.ops.object.light_add(type='SUN', rotation=(0.9, 0.2, 0.6)); bpy.context.object.data.energy = 4
bpy.ops.object.camera_add(location=(0.6, -8, 1.6), rotation=(math.pi / 2, 0, 0))
cam = bpy.context.object; cam.data.type = 'ORTHO'; cam.data.ortho_scale = 4.0; sc.camera = cam
sc.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE'
sc.render.film_transparent = True; sc.render.resolution_x = sc.render.resolution_y = 384
for fr in (3, 6, 10, 15, 21, 28, 35):
    sc.frame_set(fr)
    sc.render.filepath = f'{ROOT}/out/f{fr:02d}.png'
    bpy.ops.render.render(write_still=True)
    print('rendered', fr, 'verts', len(dom.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.vertices), flush=True)
