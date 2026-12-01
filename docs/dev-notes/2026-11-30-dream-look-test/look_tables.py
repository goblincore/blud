# docs/dev-notes/2026-11-30-dream-look-test/look_tables.py
#
# The teacher's models and its LOOKS, shared by look_test.py (the look test) and teach.py (the training set).
SD, CN, DEPTH = 'stable-diffusion-v1-5/stable-diffusion-v1-5', 'lllyasviel/control_v11f1p_sd15_depth', 'depth-anything/Depth-Anything-V2-Small-hf'
NEG = 'text, watermark, logo, cartoon, anime, bright daylight, clean, cheerful, frame, border'
STYLE = 'dim underexposed 1990s horror film still, grain, dread'
# name: (prompt, how far from the frame 0..1, how hard the depth holds the layout, seed)
LOOKS = {
    'fever': ('feverish hallucination, the room breathing and warping, smeared wet oil paint, melting edges, ' + STYLE, 0.40, 0.9, 11),
    'flesh': ('the walls, floor and ceiling are living flesh, raw wet meat, veins and sinew stretched over everything, '
              'organic body horror architecture, glistening, ' + STYLE, 0.62, 0.9, 23),
    'eyes': ('the wall is made of hundreds of wet human eyeballs, eyes embedded in every surface staring at the viewer, '
             'eyes growing in the bricks and the floor, open mouths with teeth in the wall, nightmare, ' + STYLE, 0.75, 0.45, 37),
    # The owner's direction for the game's own model (2026-11-30): flesh, rot, horror, decadence, filth, as one look.
    'filth': ('every wall, floor and ceiling overgrown with raw wet flesh and rot, veins and sinew, black mould, pus, '
              'slime and filth dripping, flies, grime-caked decadent decay, body horror, ' + STYLE, 0.62, 0.9, 23),
    'rot': ('everything rotting, black mould and pale fungus growing over every surface, rust, damp, hanging roots and '
            'cobwebs, decay, abandoned for decades, ' + STYLE, 0.58, 0.9, 41),
}

