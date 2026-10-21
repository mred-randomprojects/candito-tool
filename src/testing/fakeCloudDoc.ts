import type { AppData } from "../types";
import { appDataFromRaw } from "../appDataShape";
import { payloadFromAppData } from "../cloudPayload";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** A small seeded PRNG, so a failure reproduces. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The same data with every object's keys in a different order. */
export function shuffleKeys(value: Json, random: () => number): Json {
  if (Array.isArray(value)) return value.map((item) => shuffleKeys(item, random));
  if (value === null || typeof value !== "object") return value;
  const keys = Object.keys(value);
  for (let i = keys.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [keys[i], keys[j]] = [keys[j], keys[i]];
  }
  const shuffled: { [key: string]: Json } = {};
  for (const key of keys) shuffled[key] = shuffleKeys(value[key], random);
  return shuffled;
}

export function asJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value)) as Json;
}

/**
 * The cloud document as Firestore hands it back: map keys in a new order on
 * every read (Firestore keeps no key order), lists as written.
 */
export class ReorderingDoc {
  private raw: Json = null;
  private readonly random: () => number;
  writes = 0;

  constructor(seed = 42) {
    this.random = seeded(seed);
  }

  read(): AppData | null {
    if (this.raw === null) return null;
    return appDataFromRaw(shuffleKeys(this.raw, this.random) as Record<string, unknown>);
  }

  write(data: AppData): void {
    const { updatedAt: _serverTimestamp, ...fields } = payloadFromAppData(data);
    void _serverTimestamp;
    this.raw = asJson(fields);
    this.writes += 1;
  }
}
