# FlowPost

Social app with public and private lobbies, built with React, Node.js/Express and PostgreSQL.

Everyone picks their genres the first time they log in. These fill the "For you" tab on Global, and can be changed in Settings.

## Run it

You need **Node.js 22.12 or newer** and **PostgreSQL 13 or newer**. Keep the password you choose while installing PostgreSQL. Open a terminal in this folder, then:

```bash
npm install          # 1. install everything
npm run setup        # 2. creates server/.env, then tries the database
```

Step 2 stops with a password error the first time. Open `server/.env`, set `DB_PASSWORD` to your PostgreSQL password, save, and continue:

```bash
npm run setup        # 3. creates the "flowpost" database and tables
npm run seed         # 4. optional: demo accounts and sample posts
npm run dev          # 5. starts the site
```

Open **http://localhost:5173**. Keep the terminal running; press Ctrl+C to stop.

A `ws proxy socket error` line in the terminal just means a browser tab closed its live connection. It is harmless.

Demo accounts from step 4: `asha` (admin), `ravi` and `meera`, password `demo1234`. You can log in with the username or the email. Asha and Ravi are friends, Ravi and Meera are friends, and Asha and Meera are not, so you can test Friends only against Friends of Friends.

To see live updates and calls, log in as `asha` in a normal window and `ravi` in a private/incognito window. Allow the camera and microphone when the browser asks.

## Upgrading from an earlier version

Unzip this version over your existing `flowpost` folder so `server/.env` and `server/uploads` stay, then run:

```bash
npm install
npm run setup
npm run dev
```

What `npm run setup` changes:

- Ftags become usernames again: 3 to 50 letters, numbers, dots or underscores. Any other characters are replaced with `_`, and a name that clashes gets its account number added. Check yours in Settings.
- Every "Pull into Friends" thread becomes a repost to all friends. Old friends-thread replies stay in the database but are no longer shown.
- Existing users are asked to pick their genres the next time they log in.

## Encryption key

`npm run setup` adds `ENCRYPTION_KEY` to `server/.env`. Back it up. If it is lost, encrypted posts, messages and files can't be read again.

## Admins

```bash
npm run make-admin -- <username or email>
```

Admins get an Admin item in the account menu for reviewing reports.

## Reposts, downloads and screenshots

- Global posts can be reposted for all friends, close friends or everyone. Mark close friends on the People page. Authors can turn reposts off for a post.
- Photos and videos can only be saved when the post's author, or the chat, allows downloads. The server checks this too.
- Messages can be reposted to other chats unless the chat turns that off (any member of a DM, or the lobby owner).
- Browsers can't fully block screenshots. FlowPost blurs the page when it loses focus, covers it when Print Screen or the Mac screenshot keys are pressed, turns off printing and right-click saving of media. A phone camera or some system tools can still capture the screen; only a native mobile app can block that completely.

## Calls

Calls need `localhost` or an `https` address, because browsers only allow the camera and microphone on those. They run directly between browsers, for up to 6 people. If you put the site online, add a TURN server in `server/.env` so calls also work on strict networks.

## Forgot password

If `SMTP_HOST` in `server/.env` is empty, the reset link is printed in the terminal running `npm run dev`. Fill in the `SMTP_*` values to send real emails.

## Production build

```bash
npm run build
npm start
```

The whole site then runs on **http://localhost:4000**. Set `APP_URL` in `server/.env` to the site's public address so reset links are right. When serving over HTTPS, also set `COOKIE_SECURE=true`.

## Project layout

```
client/            React site (Vite)
  src/pages/       Global, Friends, lobbies, chats, people, settings, admin
  src/components/  Navigation, post card, editor, stories, chat
  src/Realtime.jsx Live updates
  src/Calls.jsx    Voice and video calls
server/            Express API
  src/schema.sql   PostgreSQL tables and the access rules for every lobby
  src/crypto.js    Encryption
  src/routes/      API routes
  src/realtime.js  Live updates (Socket.IO)
  src/calls.js     Call signalling
  uploads/         Encrypted photos and videos, plus avatars
```
