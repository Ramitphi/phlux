import { writeFileSync, mkdirSync } from "node:fs";

export const nowSec = () => Math.floor(Date.now() / 1000);

export function writeOut(name: string, data: unknown) {
  mkdirSync(new URL("../out/", import.meta.url), { recursive: true });
  const url = new URL(`../out/${name}.json`, import.meta.url);
  writeFileSync(url, JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  console.log(`wrote out/${name}.json`);
}

export async function getJson(url: string, init?: RequestInit): Promise<any> {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${url}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}
