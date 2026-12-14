# Woods on the topographic look: what we're aiming for

The target is the woods on a 1970s–80s Polish topographic sheet at 1:100 000. Our reference is
sheet M-34-39/40 "Częstochowa". This page describes how its woods look, so each prototype can be
checked against it, by eye and with numbers.

## 1. The look in words

Each line is something you should be able to check by looking at a render.

**Overall**
1. The woods form a patchwork. On the reference, about a quarter to a third of the land is wood. It
   comes as a few large forest complexes plus a scatter of many small woods.
2. Woods are flat, printed colour: one mid yellow-green, no outline, no shading, no texture
   except a faint print mottle. They read clearly as darker than the paper.

**Large forest complexes**
3. They're irregular and elongated, never round. They have big bays of open land (village fields)
   pushing deep into them, and tongues of forest running out along valleys and streams.
4. Their outline is organic but generalised. It's a wandering line with frequent small bumps and
   bites, about 1–3 mm across on the printed sheet. Now and then it runs straight, where the wood
   meets a road, a field boundary or a ride. Corners are slightly softened by printing. There are no
   crisp stair steps and no long smooth curves.
5. They have many clearings, from 1–2 mm specks up to openings 1–2 cm across. Clearings are
   irregular, a bit angular, and often sit around a settlement, a road or a meadow.

**Small woods**
6. There are many: dozens per sheet, from 1 mm specks up to a couple of centimetres. They come
   in many shapes: irregular, often elongated or roughly four-sided, never all alike.
7. They cluster near the big complexes and along valleys, and thin out across open farmland.

**Relation to the rest of the map**
8. Woods often end at a road, so the road runs along the forest edge. Roads also cross straight
   through woods.
9. Villages sit in open land. Woods keep back from them, and the clearing around a village joins the
   open fields.
10. River floodplains are mostly open meadow, with woods on the higher ground beside them.

**Lines on top of the woods** (overprint: drawn over the green, not cut out of it)
11. Forest rides are thin dark straight lines, roughly a grid 5–10 mm apart. Each forest complex
    has its own grid orientation. Tracks are thin dashed lines.

**What it must never look like** (each of these has gone wrong in a prototype so far)
12. Hex shapes: bumps that repeat at hex spacing, 120° corners in a row, or outlines that follow
    hex sides.
13. Smooth round blobs from blurred hexes.
14. Shards: big polygons with random angles and spiky triangles.
15. A comb or stair-step fringe of thin strips.
16. The same shape repeated, or every wood looking alike.

## 2. The game rule

The hexes are the game's terrain. The woods may wander across hex borders, but every hex must
still read correctly:

- **A forest hex** is mostly wood: at least about 70%, and its centre is wood. Clearings and
  bites are fine within that.
- **An open hex** is mostly open: at most about 20% wood, and its centre is open. Small woodlots
  and a wood edge spilling in are fine within that.
- One block of forest hexes may come out as several separate woods, as long as the rule above holds
  for every hex.

## 3. Measured targets

The prototype's `Measure` button runs the same measurement on its own render as was run on the
reference scan. Wood is detected by colour, and thin overprinted lines and lettering are bridged
over. Counts are scaled to one A3 sheet of map area (about 125 000 mm²).

| Measure | Reference | Field strips (current prototype) |
|---|---|---|
| Woods of 4–16 mm² | 78 | 4 |
| Woods of 16–64 mm² | 41 | 14 |
| Woods of 64–256 mm² | 19 | 9 |
| Woods of 256–1024 mm² | 10 | 1 |
| Woods over 1024 mm² | 9 | 3 |
| Clearings inside woods (≥ 1 mm²) | 72 | 11 |
| Edge length per 100 mm² of wood | 31 mm | 8 mm |
| Fine roughness (edge length at 0.4 mm detail ÷ at 2 mm) | 1.46 | 1.12 |
| Coarse roughness (edge length at 2 mm detail ÷ at 5 mm) | 1.59 | 2.05 |

How to read it:
- The reference is far more fragmented. It has about four times as much edge per area of wood, many
  more small woods and clearings, and more fine wobble.
- The prototype's coarse roughness is too high: its fringe is strips about 5 mm long.
- The reference also has a 1–4 mm² bin (114). Part of that bin is map symbols picked up as green,
  so the table leaves it out.
- Fine roughness on the reference is a little inflated by lettering along the wood edges.
- The prototype numbers assume the app's sample scale, a hex radius of 18 mm on paper. A different
  hex size changes every number.

## 4. Open questions

1. **How big is a hex on paper, and what does it stand for on the ground?** That decides how much of
   this detail fits inside one hex. On the reference, 1 cm is 1 km.
2. **Should woods respond to roads, villages and rivers** (points 8–10), or is that for later?
3. **Are the rides and tracks** (point 11) part of the woods' look, or a separate layer for later?
4. **Should there be a faint print mottle in the green?**
