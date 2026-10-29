// Demo network for devnet (§17 "seeded demo merchants"). Domains use the reserved .example TLD.
export type SeedItem = {
  key: string;
  title: string;
  description: string;
  category: string;
  price: number;
  photos: { file: string; prompt: string }[];
};

export type SeedMerchant = {
  key: string;
  name: string;
  domain: string;
  verified: boolean;
  categories: string[];
  items: SeedItem[];
};

const studio = "Studio product photo, soft daylight, plain off-white background, sharp focus, no text overlays.";

export const MERCHANTS: SeedMerchant[] = [
  {
    key: "noor",
    name: "Atelier Noor",
    domain: "ateliernoor.example",
    verified: true,
    categories: ["bags", "leather"],
    items: [
      {
        key: "noor-tote",
        title: "Noor everyday tote",
        description: "Vegetable-tanned tan leather everyday bag with a brass push-lock clasp and the Atelier Noor stamp. Hand-stitched in Cape Town.",
        category: "bags",
        price: 349,
        photos: [
          { file: "noor-tote-1.jpg", prompt: `Handmade tan vegetable-tanned leather everyday tote bag with two handles, a brass push-lock clasp on a small tab, and a round embossed stamp reading "ATELIER NOOR · CAPE TOWN" on the front. ${studio}` },
          { file: "noor-tote-2.jpg", prompt: `Close-up of a round embossed leather stamp reading "ATELIER NOOR · CAPE TOWN" next to a brass push-lock clasp on tan leather, visible saddle stitching. ${studio}` },
        ],
      },
      {
        key: "noor-crossbody",
        title: "Noor crossbody bag",
        description: "Small dark-brown leather crossbody bag with an adjustable strap, antique-brass buckle and stitched maker's tag inside the flap.",
        category: "bags",
        price: 229,
        photos: [
          { file: "noor-crossbody-1.jpg", prompt: `Small dark brown leather crossbody bag with a front flap, antique brass buckle and adjustable strap, a small debossed "AN" monogram on the flap. ${studio}` },
          { file: "noor-crossbody-2.jpg", prompt: `Open flap of a dark brown leather bag showing a stitched cream fabric tag reading "ATELIER NOOR · No. 0147" and an antique brass buckle. ${studio}` },
        ],
      },
    ],
  },
  {
    key: "kente",
    name: "Kente & Co",
    domain: "kenteandco.example",
    verified: true,
    categories: ["bags", "textiles", "jewellery"],
    items: [
      {
        key: "kente-bag",
        title: "Kente weave shoulder bag",
        description: "Hand-woven kente cloth shoulder bag in gold, green and red strips with leather trim and a wooden toggle. Woven in Bonwire, Ghana.",
        category: "bags",
        price: 189,
        photos: [
          { file: "kente-bag-1.jpg", prompt: `Hand-woven kente cloth shoulder bag with gold, green and red geometric strips, brown leather trim and a carved wooden toggle closure. ${studio}` },
          { file: "kente-bag-2.jpg", prompt: `Close-up of hand-woven kente cloth with gold, green and red geometric pattern and a carved wooden toggle with a small burned-in "K&C" mark. ${studio}` },
        ],
      },
      {
        key: "kente-necklace",
        title: "Krobo glass bead necklace",
        description: "Recycled-glass Krobo beads in blue, yellow and white, strung by hand with a brass clasp stamped K&C.",
        category: "jewellery",
        price: 120,
        photos: [
          { file: "kente-necklace-1.jpg", prompt: `Necklace of handmade recycled-glass Krobo beads in cobalt blue, yellow and white, irregular shapes, laid flat in a circle. ${studio}` },
          { file: "kente-necklace-2.jpg", prompt: `Close-up of a small brass clasp stamped "K&C" on a necklace of blue, yellow and white recycled-glass beads. ${studio}` },
        ],
      },
    ],
  },
  {
    key: "cape",
    name: "Cape Leatherworks",
    domain: "capeleatherworks.example",
    verified: true,
    categories: ["bags", "leather", "accessories"],
    items: [
      {
        key: "cape-backpack",
        title: "Cape everyday leather backpack",
        description: "Chestnut full-grain leather backpack with two front pockets, solid brass buckles and a numbered leather patch.",
        category: "bags",
        price: 389,
        photos: [
          { file: "cape-backpack-1.jpg", prompt: `Chestnut full-grain leather everyday backpack with two front pockets with solid brass buckles and a small rectangular leather patch on top. ${studio}` },
          { file: "cape-backpack-2.jpg", prompt: `Close-up of a rectangular leather patch debossed "CAPE LEATHERWORKS · 0219" on a chestnut leather backpack, next to a solid brass buckle. ${studio}` },
        ],
      },
      {
        key: "cape-wallet",
        title: "Cape bifold wallet",
        description: "Slim chestnut leather bifold wallet with burnished edges and a hand-stitched seam.",
        category: "accessories",
        price: 79,
        photos: [
          { file: "cape-wallet-1.jpg", prompt: `Slim chestnut leather bifold wallet, closed, burnished edges, white hand-stitched seam, small debossed "CL" logo in the corner. ${studio}` },
        ],
      },
    ],
  },
  {
    key: "quick",
    name: "QuickBags Direct",
    domain: "quickbags.example",
    verified: false,
    categories: ["bags"],
    items: [
      {
        key: "quick-tote",
        title: "Everyday leather tote",
        description: "Leather tote bag. Fast shipping from our warehouse.",
        category: "bags",
        price: 119,
        photos: [
          { file: "quick-tote-1.jpg", prompt: `Plain brown synthetic leather tote bag with two handles and a silver zip, mass-produced look. ${studio}` },
        ],
      },
    ],
  },
];

// A copier that lists Atelier Noor's real tote, with its real photos, but doesn't hold the NFT (§5.6).
export const COPIER = {
  key: "luxe",
  name: "LuxeMirror Outlet",
  domain: "luxemirror.example",
  verified: true,
  categories: ["bags"],
  copies: "noor-tote",
  title: "Noor everyday tote (mirror quality)",
  description: "Same Atelier Noor tote, 1:1 mirror quality, ships with the original QR code.",
  price: 149,
};
