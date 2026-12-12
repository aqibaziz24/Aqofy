# Aqofy — Social Hub

Aqofy is a live social hub featuring Chat Zone (Pakistan Chat & Global Chat), Private DMs, Friends & Requests, User Profiles, Giphy GIFs, Voice Notes, Media Share Mini Player, and Light/Dark themes powered by Appwrite and Express + Vite.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Create a `.env` file from `.env.example` (never commit `.env` to GitHub):
   ```bash
   cp .env.example .env
   ```
   Set `GIPHY_API_KEY` in `.env` (or in your hosting provider / AI Studio Secrets) so live Giphy trending & search GIFs are proxied safely through `/api/giphy` without exposing your API key in the browser.

3. Run in development:
   ```bash
   npm run dev
   ```

4. Build & run in production:
   ```bash
   npm run build
   npm start
   ```

## Appwrite Requirements

- Enable **Email/Password** and **Anonymous** auth providers in Appwrite Auth Settings.
- Add your deployment domain(s) (and `localhost`) under **Overview -> Integrations -> Platforms -> Web**.
- Configure the Appwrite Database tables (`profiles`, `user_settings`, `friendships`, `group_messages`, `private_messages`, `message_reactions`, `platform_stats`) with **Row/Document Security enabled** and strict `Role.users()` / `Role.user(id)` permissions.