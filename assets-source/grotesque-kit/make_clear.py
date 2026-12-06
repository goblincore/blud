# One-off: empty `mech` (grotesque-kit.blend started as a copy of trooper-kit.blend, for its materials and collections).
import bpy
for o in list(bpy.data.collections['mech'].all_objects): bpy.data.objects.remove(o, do_unlink=True)
for o in list(bpy.data.objects):
    if o.users == 0 or (o.type == 'MESH' and not o.users_collection): bpy.data.objects.remove(o, do_unlink=True)
print('MATERIALS', sorted(m.name for m in bpy.data.materials))
