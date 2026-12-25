# StockBox — Vercel + PostgreSQL Deployment Guide

This is the full-stack version of **StockBox** with **real server-side persistence**:
- **Users, salted scrypt password hashes, and roles** (`admin` / `user`) stored in PostgreSQL.
- **HttpOnly signed session cookies** (admin routes enforced on the server).
- **Categories** (custom categories like *Housing*, keywords, colors, sort order), **Products** (all 1,258 items seeded), and **per-category JSON upload/download** synced across every device and browser.

## Deploy in 4 Steps

### 1. Create a Free PostgreSQL Database
Use either **Neon** (recommended right inside Vercel Marketplace → Storage → Neon), **Vercel Postgres**, or **Supabase**. Copy your PostgreSQL connection string (`DATABASE_URL`).

### 2. Create Tables & Load Your 1,258 Products
In your database SQL Editor (Neon Console or Supabase SQL Editor):
1. Run `db/schema.sql`.
2. Run `db/seed.sql`.

Initial seeded accounts (**change both passwords immediately after first login** inside **Admin Panel → User & Role Management**):
- `admin` / `admin123` (role: `admin`)
- `user` / `user123` (role: `user`)

### 3. Deploy to Vercel
Upload this folder to a GitHub repo and import it at https://vercel.com/new (or run `npx vercel --prod` from this folder).

### 4. Set Environment Variables in Vercel
In **Project Settings → Environment Variables**, add:
- `DATABASE_URL` = your PostgreSQL connection string (with `?sslmode=require`)
- `SESSION_SECRET` = any long random string (e.g. 32+ characters)

Then trigger a **Redeploy**.
