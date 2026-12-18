/* Kinds of map: a hex battle map, a campaign map (js/campaign.js) or an area map (js/areas.js).

   Every kind is drawn by the same renderers (MM.renderMap) with the same style, so a new look or style
   setting reaches all of them. What differs by kind is kept here:
     - whether the hexes are the game's grid or only hidden terrain detail (hiddenGrid);
     - how mark sizes are read (markScale, renderDoc): on a map with hidden hexes, the sizes of marks (dots, slope
       band, dashes, roads, verges, labels, grid lines) are read as on a reference hex REF_HEX_MM across, so changing
       the terrain detail leaves the look as it is. The sizes that exist to hide the hexes (smoothing, warp, hill
       shape) stay in hex radii;
     - a kind's own starting style values (STYLE), the tools it has and the style groups it shows. */
(function () {
  const MM = window.MM;
  const SQ3 = Math.sqrt(3);

  const names = { hex: 'Hex (Battle)', area: 'Area', campaign: 'Point to Point (Campaign)' };
  const KINDS = ['hex', 'campaign', 'area'];
  const of = (doc) => (doc && KINDS.includes(doc.kind) ? doc.kind : 'hex');
  const hiddenGrid = (doc) => of(doc) !== 'hex';

  const REF_HEX_MM = 25;
  const MARK_KEYS = ['hillSlope', 'slopeDotSpacing', 'slopeDotSize', 'forestDotSpacing', 'forestDotSize', 'marshSpacing', 'roadWidth',
    'roadClearance', 'labelSize', 'gridWidth'];
  // the hex radius marks are sized by, in map units
  const markScale = (doc) => (hiddenGrid(doc) ? (REF_HEX_MM * (MM.PXMM || 5)) / SQ3 : doc.hexSize);
  // the doc as the renderers should see it: on a map with hidden hexes, the mark sizes converted for its hexes
  function renderDoc(doc) {
    if (!hiddenGrid(doc) || doc.markScaled) return doc;
    const f = markScale(doc) / doc.hexSize, st = Object.assign({}, doc.style);
    for (const k of MARK_KEYS) if (typeof st[k] === 'number') st[k] *= f;
    return Object.assign({}, doc, { style: st, markScaled: true });
  }

  /* Each kind's own starting style values, as on the reference hex: a 1.6 mm slope band, 1.1 mm roads, 0.5 mm verges.
     An area map's borders use the grid's settings (colour, weight, hand-drawn), 0.5 mm wide as in the prototype. */
  const STYLE = {
    hex: {},
    campaign: { hillSlope: 0.11, roadWidth: 0.076, roadClearance: 0.035, gridMode: 'none' },
    area: { hillSlope: 0.11, roadWidth: 0.076, roadClearance: 0.035, gridMode: 'none', gridWidth: 0.035 },
  };
  // the style a new map of this kind starts from, given the current one (colours and look are kept)
  function startStyle(kind, from, fromKind) {
    const st = JSON.parse(JSON.stringify(from));
    if (kind === fromKind) return st;
    for (const k in STYLE[fromKind] || {}) st[k] = JSON.parse(JSON.stringify(MM.DEFAULT_STYLE[k]));
    return Object.assign(st, JSON.parse(JSON.stringify(STYLE[kind] || {})));
  }

  /* tools a kind has not got; 'key' (key places) is the area map's own. Villages, buildings, forts, works and fields
     size themselves by the hex, so they wait until they are sized on paper for maps with hidden hexes. */
  const NO_TOOLS = {
    hex: ['key'],
    campaign: ['field', 'works', 'town', 'house', 'fort', 'marker', 'key', 'exclude'],
    area: ['field', 'works', 'town', 'house', 'fort', 'marker', 'exclude'],
  };
  const hasTool = (doc, t) => !NO_TOOLS[of(doc)].includes(t);
  // style groups a kind has nothing to style with; groups tagged with a kind show only on that kind
  const NO_STYLE = {
    hex: [],
    campaign: ['Field parcels', 'Fieldworks', 'Settlements', 'Hex grid & markers'],
    area: ['Field parcels', 'Fieldworks', 'Settlements', 'Hex grid & markers'],
  };
  const showsStyle = (doc, group, tag) => (KINDS.includes(tag) ? of(doc) === tag : !NO_STYLE[of(doc)].includes(group));

  // looks that draw only some kinds (if look.kinds is set); otherwise every look draws every map kind
  const hasLook = (doc, look) => !look.kinds || look.kinds.includes(of(doc));
  const lookFor = (doc) => { const look = MM.lookOf(doc.style); return hasLook(doc, look) ? look : MM.LOOKS.watercolour; };

  MM.Kinds = { KINDS, names, of, hiddenGrid, REF_HEX_MM, MARK_KEYS, markScale, renderDoc, STYLE, startStyle, NO_TOOLS, hasTool, NO_STYLE, showsStyle, hasLook, lookFor };
})();
