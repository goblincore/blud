# Imp: the HANDS. Proper clawed hands (clawed_hand.py), where the first pass had burning sockets caged by talons and fed by
# cables down the arms (owner, 2027-01-01: "give them proper clawed hands"). The fireball builds in the right palm.
# The old parts are dropped here so a saved .blend loses them too.
exec(open(find('clawed_hand.py')).read(), globals())
drop(['spine|conduit', 'clavicle.l|conduit', 'clavicle.r|conduit', 'upperArm.l|conduit', 'upperArm.r|conduit',
      'foreArm.l|conduit', 'foreArm.r|conduit'])
# Long and lean, as he is. The hide is nearly his own at the wrist and sooty at the fingertips.
clawed_hand(K=1.0, girth=0.92, wrist=0.030, skin_tint=(1.0, 1.0, 1.0), tip_tint=(0.34, 0.27, 0.25))
