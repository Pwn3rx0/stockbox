-- StockBox Migration: Add Lots Support (safe to run on existing Lot 34 data)
-- Run this ONCE in Supabase SQL Editor for your existing database.

CREATE TABLE IF NOT EXISTS lots (
  code TEXT PRIMARY KEY,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure Lot 34 exists for all current products
INSERT INTO lots (code, note)
VALUES ('34', 'Default existing lot')
ON CONFLICT (code) DO NOTHING;

-- Add lot column to products (existing rows automatically become '34')
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS lot TEXT NOT NULL DEFAULT '34';

UPDATE products
SET lot = '34'
WHERE lot IS NULL OR TRIM(lot) = '';

CREATE INDEX IF NOT EXISTS idx_products_lot ON products(lot);
