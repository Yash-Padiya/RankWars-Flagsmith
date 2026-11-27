import { faker } from '@faker-js/faker';
import { createPool } from '../src/db.js';
import { env } from '../src/env.js';

// Fixed seed + fixed reference date => identical catalogue (names, ids, sales)
// on every machine, so experiment runs are reproducible.
faker.seed(20261127);
faker.setDefaultRefDate('2026-01-01T00:00:00Z');

const PRODUCTS_PER_CATEGORY = 60;

// Zipf-like sales: the product at popularity rank r sells ~ TOP_SELLER / r^ZIPF_S.
// With s = 1.15 the top item sells ~110x more than the 60th: a few bestsellers, a long tail.
const TOP_SELLER_SALES = 25_000;
const ZIPF_S = 1.15;

interface CategorySpec {
  category: string;
  // Head phrases are repeated on purpose: most names share the first phrase
  // (e.g. "Wireless Headphones"), so broad queries match dozens of products
  // and ranking order actually matters.
  phrases: string[];
  features: string[];
  price: [number, number];
}

const CATEGORIES: CategorySpec[] = [
  { category: 'headphones', phrases: ['Wireless Headphones', 'Wireless Headphones', 'Noise Cancelling Headphones', 'Over-Ear Headphones', 'Bluetooth Earbuds'], features: ['40-hour battery', 'active noise cancelling', 'memory foam ear cushions', 'multipoint Bluetooth', 'foldable design', 'low-latency mode'], price: [29, 399] },
  { category: 'laptops', phrases: ['Laptop', 'Gaming Laptop', 'Ultrabook Laptop', 'Business Laptop', '2-in-1 Laptop'], features: ['16GB RAM', '1TB SSD', '14-inch display', 'backlit keyboard', 'all-day battery', 'dedicated graphics'], price: [399, 2499] },
  { category: 'running shoes', phrases: ['Running Shoes', 'Running Shoes', 'Trail Running Shoes', 'Road Running Shoes', 'Marathon Racing Shoes'], features: ['breathable mesh upper', 'carbon plate', 'responsive foam midsole', 'grippy rubber outsole', 'wide toe box', 'reflective details'], price: [49, 249] },
  { category: 'smartphones', phrases: ['Smartphone', '5G Smartphone', 'Android Smartphone', 'Camera Smartphone', 'Compact Phone'], features: ['triple camera', 'OLED display', '5000mAh battery', 'fast charging', '256GB storage', 'IP68 water resistance'], price: [149, 1299] },
  { category: 'smartwatches', phrases: ['Smartwatch', 'Fitness Smartwatch', 'GPS Smartwatch', 'Fitness Tracker', 'Hybrid Watch'], features: ['heart rate monitor', 'built-in GPS', 'sleep tracking', '7-day battery', 'AMOLED screen', 'swim-proof'], price: [39, 599] },
  { category: 'coffee makers', phrases: ['Coffee Maker', 'Drip Coffee Maker', 'Espresso Machine', 'Pod Coffee Maker', 'Cold Brew Maker'], features: ['programmable timer', 'thermal carafe', '15-bar pump', 'milk frother', 'built-in grinder', 'auto shut-off'], price: [25, 899] },
  { category: 'backpacks', phrases: ['Laptop Backpack', 'Travel Backpack', 'Hiking Backpack', 'Laptop Backpack', 'Daypack'], features: ['padded laptop sleeve', 'water-resistant fabric', 'USB charging port', 'hidden anti-theft pocket', 'ergonomic straps', '30L capacity'], price: [19, 249] },
  { category: 'office chairs', phrases: ['Office Chair', 'Ergonomic Office Chair', 'Mesh Office Chair', 'Gaming Chair', 'Executive Desk Chair'], features: ['adjustable lumbar support', '4D armrests', 'breathable mesh back', 'tilt lock', 'headrest', 'silent casters'], price: [79, 1199] },
  { category: 'bluetooth speakers', phrases: ['Bluetooth Speaker', 'Portable Bluetooth Speaker', 'Waterproof Bluetooth Speaker', 'Party Speaker', 'Smart Speaker'], features: ['360-degree sound', 'IPX7 waterproof', '24-hour playtime', 'deep bass', 'stereo pairing', 'built-in microphone'], price: [19, 499] },
  { category: 'monitors', phrases: ['Monitor', '4K Monitor', 'Gaming Monitor', 'Ultrawide Monitor', 'USB-C Monitor'], features: ['IPS panel', '144Hz refresh rate', 'HDR support', 'height-adjustable stand', 'USB-C 65W charging', 'thin bezels'], price: [99, 1499] },
];

// Fictional brands only: avoids real trademarks and keeps brand words from
// colliding with category words in full-text search.
const BRANDS = ['Auralis', 'Nordwave', 'Kestrel', 'Voxen', 'Lumora', 'Brightfield', 'Zentro', 'Quillon', 'Okapi', 'Halvard', 'Trevi', 'Marlow', 'Corvex', 'Sylph', 'Pinemark'];
const MODIFIERS = ['Pro', 'Max', 'Lite', 'Air', 'Studio', 'Sport', 'Plus', 'Elite', 'Neo', 'Core'];

interface ProductRow {
  name: string;
  description: string;
  category: string;
  price: number;
  rating: number;
  salesCount: number;
  createdAt: Date;
}

function zipfSales(rank: number): number {
  const noise = faker.number.float({ min: 0.85, max: 1.15 });
  return Math.max(1, Math.round((TOP_SELLER_SALES / rank ** ZIPF_S) * noise));
}

function makeProduct(spec: CategorySpec, popularityRank: number): ProductRow {
  const phrase = faker.helpers.arrayElement(spec.phrases);
  const model = `${faker.helpers.arrayElement(['X', 'S', 'Z', 'Q', 'M'])}${faker.number.int({ min: 10, max: 990 })}`;
  const [f1, f2, f3] = faker.helpers.arrayElements(spec.features, 3);
  return {
    name: `${faker.helpers.arrayElement(BRANDS)} ${faker.helpers.arrayElement(MODIFIERS)} ${phrase} ${model}`,
    description: `${phrase} with ${f1}, ${f2} and ${f3}. Great for everyday use in the ${spec.category} range.`,
    category: spec.category,
    price: faker.number.float({ min: spec.price[0], max: spec.price[1], fractionDigits: 2 }),
    // Independent of sales on purpose: we don't want to bake the hypothesis into the data.
    rating: faker.number.float({ min: 2.8, max: 5, fractionDigits: 1 }),
    salesCount: zipfSales(popularityRank),
    createdAt: faker.date.between({ from: '2024-01-01T00:00:00Z', to: '2025-12-31T00:00:00Z' }),
  };
}

function buildCatalogue(): ProductRow[] {
  return CATEGORIES.flatMap((spec) => {
    // Shuffle ranks so a product's popularity is unrelated to its insert order (and id).
    const ranks = faker.helpers.shuffle(Array.from({ length: PRODUCTS_PER_CATEGORY }, (_, i) => i + 1));
    return ranks.map((rank) => makeProduct(spec, rank));
  });
}

async function main() {
  const products = buildCatalogue();
  const pool = createPool(env.DATABASE_URL);
  try {
    // RESTART IDENTITY => product ids are identical on every reseed.
    // Clicks/searches are wiped too because they reference product ids.
    await pool.query('TRUNCATE clicks, search_logs, products RESTART IDENTITY');
    // One parameterised statement: each column is sent as an array and unnest()
    // turns the arrays back into rows. No string-built SQL, no 600 round trips.
    await pool.query(
      `INSERT INTO products (name, description, category, price, rating, sales_count, created_at)
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::numeric[], $5::numeric[], $6::int[], $7::timestamptz[])`,
      [
        products.map((p) => p.name),
        products.map((p) => p.description),
        products.map((p) => p.category),
        products.map((p) => p.price),
        products.map((p) => p.rating),
        products.map((p) => p.salesCount),
        products.map((p) => p.createdAt),
      ],
    );
    console.log(`seeded ${products.length} products across ${CATEGORIES.length} categories`);
  } finally {
    await pool.end();
  }
}

await main();
