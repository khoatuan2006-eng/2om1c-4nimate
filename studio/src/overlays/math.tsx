import React from 'react';




export function hash01(seed: number) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export function escapeAttr(val: string) {
  return String(val ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}
