// "Theme" pictures: the AI redesigns the whole room in a style at a budget, with furniture it designs itself (no catalogue
// items or reference pictures). The architecture stays. Pure data and functions, shared by the studio and the server:
// the browser only ever sends the two ids, so no free text reaches the model.

export const THEMES = [
  { id: 'modern', name: 'Modern', look: 'clean lines, sleek furniture on slim exposed legs, neutral and earthy tones, wood, metal and glass, linear lighting' },
  { id: 'royal', name: 'Royal', look: 'regal and formal, deep jewel tones with ivory and gold, tufted upholstery, carved details, chandeliers, rich drapes' },
  { id: 'minimal', name: 'Minimal', look: 'very few pieces, open space, hidden storage, white, grey and black, plain surfaces, concealed lighting' },
  { id: 'warm', name: 'Warm', look: 'cosy and inviting, beige, terracotta and oak, soft boucle and linen, rounded shapes, warm light' },
  { id: 'contemporary', name: 'Contemporary Luxury', look: 'polished current luxury, cream, taupe and black, velvet, sculptural pieces, textured wall panels, one statement light' },
  { id: 'scandinavian', name: 'Scandinavian', look: 'light and calm, white and pale ash or oak, slim simple furniture, soft textiles, plants, warm lamps' },
  { id: 'industrial', name: 'Industrial', look: 'raw loft feel, grey, rust and black, brick or concrete textures, aged metal and leather, metal pendant lights' },
  { id: 'transitional', name: 'Transitional', look: 'classic shapes with modern simplicity, brown, taupe and grey, plush fabric, rich wood, understated chandeliers' },
  { id: 'traditional', name: 'Traditional', look: 'formal and symmetrical, dark wood, classic sofas and wingback chairs, mouldings, patterned rugs, wall sconces' },
  { id: 'art-deco', name: 'Art Deco', look: 'glamorous geometry, black, white and gold, brass and marble, curved velvet seating, sunburst and stepped motifs' },
  { id: 'mid-century', name: 'Mid-century', look: 'retro warmth, teak and walnut, tapered legs, mustard, avocado and teal accents, globe and arc lamps' },
  { id: 'bohemian', name: 'Bohemian', look: 'colourful and layered, rattan, vintage pieces, patterned rugs and cushions, many plants, lanterns' },
];

export const BUDGETS = {
  value: 'LOW budget, and it must LOOK low budget: plain flat-pack and mass-market furniture of simple shapes, the style shown only through colour; plain painted walls (at most one accent wall), laminate or basic tiles, cotton or polyester. NO marble, velvet, brass or gold furniture, designer chandeliers, custom joinery or patterned wallpaper on every wall',
  premium: 'MID budget, comfortable but not lavish: good ready-made furniture, engineered wood or large tiles, paint with one feature wall, linen and quality fabrics, one or two feature pieces. No marble floors, bespoke designer furniture or oversized chandeliers',
  luxury: 'HIGH budget: premium designer furniture and decor; marble or solid wood, panelling, velvet and leather, brass details, layered designer lighting',
};
export const BUDGET_NAMES = { value: 'Low', premium: 'Mid', luxury: 'High' };

/** { theme, budget } -> the theme and budget it names, or null when either is unknown. */
export function restyleOf(pick) {
  const theme = THEMES.find((t) => t.id === pick?.theme);
  const budget = pick?.budget ?? 'luxury';
  return theme && Object.hasOwn(BUDGETS, budget) ? { theme, budget } : null;
}

const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

/** The catalogue products to use, each with its reference picture's place among the images (the room photo is the first). */
function productBlock(products) {
  if (!products.length) return '';
  let n = 0;
  const lines = products.map((p) => {
    const what = [p.typeName, p.variantName, p.finishName, p.colourName && `${p.colourName}${p.hex ? ` (${p.hex})` : ''}`].filter(Boolean).join(', ');
    return `- ${what}${p.refKey ? `: copy it from the ${ORD[++n]} image` : ''}`;
  });
  return `
CATALOGUE PRODUCTS (these decide the furniture and materials; they override the style and budget wording above):
${lines.join('\n')}
- Reproduce each product EXACTLY as in its reference image: same shape, arms, legs, details, material, pattern and colour. Do not swap in a similar item or invent a different design.
- A furniture or fixture product replaces each old piece of that kind where it stands; repeat it where there are several. If the room has no piece of that kind, do not add one.
- A floor, wall or ceiling product covers that whole surface, following the existing surfaces.
- The reference images show only the product: never copy their room, background, windows, lighting or camera angle.
- Pieces not listed here keep their place and size; only their colour or material may follow the style.
`;
}

export function restylePrompt({ roomType, theme, budget, products = [] }) {
  const room = roomType ? String(roomType).replace('_', ' ') : 'room';
  return `You are an interior designer redesigning the ${room} in this photograph. Edit this exact photograph into the same room after a complete interior makeover.

STYLE: ${theme.name}: ${theme.look}.
${BUDGETS[budget]}.
The budget limits the style: where they disagree, follow the budget.
${productBlock(products)}
THIS IS AN IN-PLACE REPLACEMENT, NOT A NEW LAYOUT (most important):
- Each old piece of furniture or fixture is swapped for a new one of this style IN EXACTLY THE SAME PLACE: same position on the floor or wall, same footprint, about the same size, facing the same way.
- The same number of pieces. Do NOT add anything where there was nothing (no extra furniture, plants, rugs, curtains, blinds, lamps, art or accessories), and do NOT move or remove pieces. A window with no curtain or blind stays bare.
- What may change: the design, material and colour of those pieces, and the colour or material of the floor and walls.
- The ceiling keeps its exact shape, height and edges: no false ceiling, cove, coffer, beam or panel is added. Its light fittings stay where they are.
- Use only materials suited to a ${room} (water-resistant in a bathroom, easy to clean in a kitchen).
- Where the style or budget wording suggests adding or rearranging things, this section wins.

KEEP THE ARCHITECTURE EXACTLY AS IT IS:
- Same camera position, lens, perspective, framing, crop and aspect ratio.
- Never move, add, remove, resize or reshape walls, corners, beams, columns, ledges, windows, window frames, ventilators, doors, door frames, handles, openings, niches, cut-outs or stairs.
- WINDOWS, DOORS AND CUT-OUTS: look at the original first and count every window, side window, glass door, fixed pane, ventilator, exhaust fan and niche, including narrow ones at the edges of the photo. Every one must appear in your result in the same position with the same outline, width, height, frame, glazing bars and pane pattern, and just as visible. Never cover one with a curtain or furniture, never turn glass into wall, never merge, narrow or redraw them.
- Exhaust fans, switches, sockets, mirrors, taps, pipes, fireplaces, stoves with their flues, air conditioners and plumbed fixtures stay exactly where they are.
- The view outside the windows and the direction of daylight stay the same.

FINAL CHECK before answering: lay your result over the original. Every wall edge, window, door, fan, mirror and fixture must be in the same place; nothing added, nothing missing, nothing moved. Only designs, materials and colours differ, in the ${theme.name} style. Photorealistic. No text or watermark. Return only the edited photo.`;
}
