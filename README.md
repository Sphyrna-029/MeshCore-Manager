# MeshCore Manager

A client for [MeshCore](https://github.com/meshcore-dev/MeshCore) companion radios. It covers what the official
MeshCore app does and adds an emoji picker and inline images and GIFs. It also runs as an installable web app.

**Use it in your browser:** <https://sphyrna-029.github.io/MeshCore-Manager/>, in Chrome, Edge or another
Chromium-based browser. It connects over USB or Bluetooth; Wi-Fi radios need the desktop app.

Electron, React, TypeScript, Tailwind and shadcn/ui. The companion protocol is implemented from the firmware source in
`src/renderer/src/lib/meshcore/`.

## Screenshots

**Coverage estimate**

![A repeater's estimated coverage drawn over 3D terrain, with the coverage settings panel beside the map](docs/screenshots/coverage.png)

**Link profile**

![A link profile between two points on the 3D map, with the elevation chart and link figures in the side panel](docs/screenshots/p2p_coverage.png)

**Sensor telemetry**

![Telemetry graphs for a sensor node: voltage, current, power, energy and inputs over 24 hours](docs/screenshots/sensor_graph.png)

**Contact cleanup** and **auto replies**

<p>
  <img src="docs/screenshots/contact_manager.png" alt="The Clean up contacts dialog, listing contacts not heard for over 30 days to remove from the radio" width="55%">
  <img src="docs/screenshots/auto-reply.png" alt="The New auto reply dialog, with a reply template, its placeholders and a preview" width="43%">
</p>

## Features

- **Connect** over USB serial, Bluetooth LE (PIN pairing) or Wi‑Fi/TCP, with auto-reconnect.
- **Chats**: direct messages with delivery receipts, retries and flood fallback; channels (public, `#hashtag`,
  private, shared by link or QR) with a count of repeaters heard rebroadcasting; @mentions; replies (hover a message
  in a channel or room and click Reply: it's sent as an @mention, and your copy keeps a quote of the original); room
  servers; search; drafts; unread counts; desktop notifications. History is stored locally for each radio. Click a
  sender's name in a channel or room to see their contact details beside the chat (if several contacts advertise that
  name, you pick one).
- **Emergency channels**: mark a channel as an emergency channel from its chat menu (on this computer only). Its
  messages alert you in red whatever the notification settings: a toast in the app and a system notification that
  makes a sound and stays on screen until you open the chat (on Linux it also gets through Do Not Disturb). The channel
  can't be muted, its unread count and the Chats badge turn red, and it moves to the top of the list while it has
  unread messages.
- **Emoji and media**: an offline emoji picker, GIF search (GIPHY or Tenor), and inline previews for image, GIF and
  video links.
- **Contacts**: filters, favourites, a Discovered list for manual-add mode, add by link or signed advert, share by QR,
  path discovery, trace route, type a route by hand or pick its repeaters by name, reset a path, telemetry, and
  per-contact telemetry permissions.
- **Contact cleanup**: free slots on the radio by removing contacts in bulk, picked by when they were last heard, type
  and route length. Favorites are always kept, and by default so is anyone you've messaged or given a nickname or notes.
- **Nicknames and notes**: your own name and notes for any contact, kept on this computer only and shown everywhere
  the app names it (chats, channel senders, the map, routes). Search finds notes too.
- **Blocking**: ignore a node's messages on this computer, from its contact details, a chat's menu, or a message in a
  channel or room. Blocked messages are never saved and never notify you; the radio still receives them. Channel
  messages carry only a name, so in channels a block matches the sender's name.
- **Prefix clashes**: paths name repeaters by their first key byte, so the app flags repeaters that share one (in
  contacts, on the map and in the trace tool), lists them under Contacts, Prefix clashes, and shows how many clashes
  each path hash size would leave.
- **Repeaters and rooms**: log in, then view status, neighbours, telemetry, the access list and a CLI console.
- **Room web pages**: a room running the web pages room server firmware answers `GET /path` with a short page, sent
  only to radios that hear it directly, in chunks of one LoRa packet each. The room's Page view shows it where the
  chat would be, as it arrives: gemtext (`#` headings, `*` bullets, `=>` links) or a small, sanitised subset of HTML.
  Gemtext pages also take a little markdown: `**bold**`, `*italic*`, `` `code` ``, `~~struck~~`, `[label](/page)` links
  inside a line, `- ` and `1.` lists, `####` headings, `---` rules and `| a | b |` tables. Text with no closed marks
  reads as before.
  Links to other pages send a new request; web links open in your browser. Type a path in the address bar, like `/art`,
  to ask for that page. Back returns to the page before, from what already arrived; each room keeps its history while you
  switch to Chat or another conversation, and after a restart. Switch back to Chat from the room's header.
  A page you've loaded before shows straight away while the room checks whether it changed; if it hasn't, the room
  sends one short packet instead of the whole page. Load again (↻) always fetches the whole page.
  Until you log in to a room, its login form takes the place of the page and chat. If you've loaded pages from it
  before, **Offline mode** shows those saved pages and posts without sending anything; links to pages you never
  loaded are greyed out.
  A page can set its own look with one line, `%theme bg=#0f1f17 fg=#e6efe4 accent=#7ee2a8 font=mono`: hex colours
  and sans, serif or mono only, applied to the page area, with unreadable text colours replaced.
  Logged in as the room's admin, **Edit** opens a page editor: theme colours, presets and font, buttons for headings,
  bullets, quotes, preformatted text and links, templates to start from (a channel index), a live preview, and a meter
  of the page's bytes and packets as you type. Its page picker lists and searches the room's pages, adds new ones at a
  path like `/news` (32 on a T-Beam room) and deletes them: **Delete pages…** ticks any number at once, or a whole
  section by filtering on `/t`, and deletes them with progress, stop and carry on. The Templates menu can also put a whole wiki on the room:
  32 short pages (start here, rules, channels, network, guides, hardware, troubleshooting, FAQ, glossary, emergency,
  events), using tables, numbered steps and `code`. Every page fills its three packets, to show how much a page
  holds: 96 packets, about 13 kB. `[Brackets]` mark what to fill in. It uploads page by page with progress, and can
  stop and carry on.
  Publishing uploads the page with console commands, so it works from anywhere on the mesh; the room only switches to
  it once every packet has arrived. The mock radio's Web Room can be edited too (log in with `admin`).
  The mock radio's Web Room serves two sample pages.
- **Forum**: a room's `/b` page lists its topics, latest first; open one to read its posts and reply, or start a new
  topic from the list. The room builds these pages itself, so they cost nothing until someone opens them, and a post
  is one packet to the room: a title up to 40 bytes and text up to 120. Posts carry the poster's key, so names can't
  be faked. Read-only guests can read but not post, and anyone but an admin can post 5 times an hour (a room
  setting). When the room
  runs out of space, the topic that has been quiet longest goes, whole. Pages are packed full: a long post goes on
  into the next packet, a topic's title comes only on its first page, and the app draws the links back to the forum
  and to earlier posts, so a page holds 2 full-length posts or 5 of 50 bytes. The list shows each topic's replies and
  latest post, and for topics opened here before, who started it and how it starts; **New topic** is in the forum's
  header. In a topic, the post that started it stands apart from the replies, and replies by whoever started it are
  marked. You can delete your own posts (your
  topic's first post deletes the topic, while nobody else has replied); admins can delete any. Topics with posts you
  haven't seen are marked, from what this device has loaded, so it costs no airtime. Like pages, the forum only loads
  in direct range of the room. The mock radio's Web Room has a forum with one post of yours: log in with `hello` to
  post, or `admin` to delete any post.
- **Mail**: a web room keeps messages for people who aren't around. In the room's **Mail** tab, leave a message for
  someone from your contacts, or by their key, up to 120 bytes. The room gives it to them alone the next time they log
  in, from anywhere they can log in from, and tells you when it has: each message you left shows whether it's waiting,
  delivered, or why the room didn't take it, with the time it has left while waiting. The tab works like email: an
  inbox, unread, starred, sent, an outbox of what's still waiting, and a trash, with search, a reading pane on wide
  windows, reply, forward, try again, and a count of unread mail on the tab. Read marks, stars and the trash are kept on
  this device only. Messages for you arrive like direct messages, with an alert. The room keeps a message 7 days at most and 8 waiting from each person; it counts toward the
  posts an hour limit, and guests and read-only logins can't leave any. Mail comes as the room's own messages, which
  nobody else can fake. On a room that says which features it has on, the tab shows when mail is on, or when you have
  mail there. Otherwise it shows once the room has served a page, as a room without the firmware would post a message
  to its chat; one with web pages but no mailbox refuses it, and the tab says so. The mock radio's Web Room has
  messages from Alice and two others for you, and has whoever you write to that it knows log in 20 s later.
- **Room settings**: logged in as a web room's admin, **Room settings** in the room's ⋯ menu opens its settings, whichever tab is open, over console
  commands like the editor, so they work from anywhere on the mesh.
  - **Features**: the pages, the forum and the chat can each be off, kept for members, or open to anyone, and mail can
    be on or off. Members know the room password or are on the list of users; anyone else can log in as a guest and
    read what's open. A guest who asks for a members-only page gets one saying so, with a box for the password under
    it. Off, a feature's tab goes for everyone: pages and the forum stay visible to admins only, so they can set them
    up; the room takes no chat (and says so to anyone who sends some) and sends none; it takes no new mail but still
    gives out what it has. With pages off and the forum on, the page view opens the forum. The app asks the room what
    it has on after each login, in one small request that rooms on other firmware ignore.
  - **Passwords**: the room password (changing it logs out everyone who used the old one) and the admin password.
  - **Users**: everyone the room knows, with when it last heard them. People on the list get in by their key, with
    or without the password, as admin, member, read only (reads everything, posts nothing) or blocked (can't log in
    at all). Add someone from your contacts or by their key, change their role, or take them off the list. Those
    logged in with the password, or as guests, can be put on the list from here too.
  - **Pages**: packets per page (1 to 6), packet size (80 to 155 bytes), tries per packet and the gap between
    packets. The editor and the Templates upload follow the room's sizes; pages already on the room keep theirs.
    Forum pages are built by the room and always use 3 full packets.
  - **Forum and mail**: posts and mail an hour for each member, or no limit, and how much mail is waiting.

  These need the room server firmware with settings; on older firmware the page says so. The mock radio's Web Room
  has them, with a few users on its list to start with.
- **Map**: nodes on OpenFreeMap tiles; right-click to set your location.
- **Routes on the map**: a contact's stored path, a trace with the SNR of every leg, or the route a message came by.
  Messages received while the app is connected keep every copy heard, so you can compare the routes a flood took,
  and your channel posts show which repeaters were heard relaying them. Hops are named by key prefix; when several
  repeaters share one, the shortest route is drawn and marked as uncertain.
- **Live traffic**: packets pulse along the route they took as your radio hears them, with a running list beside the
  map that you can minimize to keep the map wide. Packets on a stored route are listed but not drawn, since they only
  carry the hops still ahead.
- **Node tracking**: follow any contact's position as a trail on the map. It runs in the background, whatever else
  you're doing in the app, until you stop it. Positions come from the node's adverts and from asking it for its GPS
  position on a timer you choose (it must have GPS and share its location with you). Trails are kept on this computer.
- **Range tools** (ported from [map.meshcore.io](https://github.com/meshcore-dev/map.meshcore.io)):
  - *Coverage estimate* for your radio, any node or a picked point, up to 6 sites at once: TX power, antenna type
    (omni, yagi, panel) with beam width and direction, gain, height, distance, clutter and ridge rounding. Nodes out of
    reach are dimmed, the ones in reach are counted by link quality, and overlaps between sites can be highlighted.
  - *Link profile* between two nodes or points: terrain, trees and buildings, line of sight and first Fresnel zone,
    with link margin, path loss breakdown, distance and bearings.
  - *3D view*: Mapterhorn terrain with hill shading; the profile's line of sight and Fresnel zone drawn through the
    air, and the selected site's radio shadow (how high a receiver must be to see the antenna).
- **Tools**: RX packet log with decoding and channel decryption, trace path, a live noise-floor chart, radio
  statistics, and the companion's own CLI (firmware v1.14+).
- **Settings**: name, location, BLE PIN, private key export and import, LoRa presets and parameters, TX power, path
  hash size, auto-add rules, location and telemetry privacy, flood scope, timing, board options, reboot and factory
  reset. App preferences: theme, notifications, media previews and GIF keys.

## Run

```sh
npm install
npm run dev            # development, with hot reload
npm run dev:web        # renderer only at http://localhost:5173, for Chromium (Web Serial, Web Bluetooth)
npm run build:web      # the web app (PWA) in dist/web
npm run preview:web    # serves dist/web at http://localhost:4173
npm run build && npx electron .   # production build, unpackaged
npm run dist:linux     # AppImage and .deb in release/
```

### Without a radio

`scripts/mock-radio.mjs` emulates a companion radio over TCP. It has made-up contacts, channels, background traffic,
repeaters you can log in to (password `admin`), traces, telemetry and so on.

```sh
npm run mock -- 5000
```

Then choose **Connect → Wi‑Fi** and enter `127.0.0.1`, port `5000`.

## Web app

`npm run build:web` writes a static site to `dist/web`. Host it on an HTTPS site (USB, Bluetooth and the service
worker need HTTPS; `localhost` counts too), then install it with the browser's install button or
**Settings → App → Install**. To serve it from a subfolder, set the path when building, e.g.
`BASE_PATH=/MeshCore-Manager/ npm run build:web`. On a phone, the back button or gesture goes back a screen: from a
sender's details to the chat, from a chat to the list, and from the other tabs to Chats.

Every push to `main` publishes it to GitHub Pages (`.github/workflows/pages.yml`), after the typecheck and tests pass.

- **Browsers**: Chrome or Edge. USB needs a desktop browser; Bluetooth also works in Chrome on Android. Firefox and
  Safari have neither, so there they only show saved history.
- **Wi‑Fi radios** can't be reached from a web page. `dev:web` and `preview:web` include a local bridge for testing; a
  hosted copy has none, so use USB, Bluetooth or the desktop app.
- **Offline**: the app opens without internet, and map and terrain tiles you have viewed stay cached for 30 days. GIFs
  and images are never cached.
- **Updates**: when a new version is deployed the app shows **Update ready**, and **Reload** switches to it. It checks
  hourly while open.
- Messages are stored in the browser for that site, separately from the desktop app.
- **Phones** under 768 px wide get a phone layout: tabs along the bottom, chats and contact details full screen with
  a back button, and the map's tools in a sheet over the map. Turned sideways, most phones are wider than that and get
  the desktop layout.

## Notes

- **Images can't travel over LoRa.** A message carries at most 160 bytes of text, so images and GIFs are sent as short
  links. They are shown inline when the link points to an image, GIF or video. GIPHY picks are shortened to
  `i.giphy.com/<id>.webp` to save space. Pasting an image file explains this instead of sending it.
- **GIF search** needs a free API key from [GIPHY](https://developers.giphy.com/dashboard/) or
  [Tenor](https://developers.google.com/tenor/guides/quickstart), set in **Settings → App**. Pasting a GIF link
  works without a key.
- **Linux serial access**: your user must be in the group that owns `/dev/ttyUSB*` / `/dev/ttyACM*` (`uucp` on Arch,
  `dialout` on Debian and Ubuntu). Log out and back in after `sudo usermod -aG <group> $USER`.
- **Linux Bluetooth**: Web Bluetooth is switched on by the app (`enable-experimental-web-platform-features`); BlueZ
  must be running.
- Map tiles come from [OpenFreeMap](https://openfreemap.org). Without internet the map shows nodes on a plain
  background.
- **Coverage estimates** use the connected radio's frequency, bandwidth and spreading factor (or a preset from the
  panel). The model is free-space loss plus Deygout diffraction over terrain (ITU-R P.526) and clutter (ITU-R P.2108),
  with forests from OpenStreetMap: a crude estimate for comparing sites, not a promise of a link. It needs internet for
  terrain ([Mapterhorn](https://mapterhorn.com), falling back to AWS Terrain Tiles) and land cover (OpenFreeMap), and
  runs in a background worker. In 3D, right-drag or Ctrl+drag turns and tilts the map.
- Radio presets are fetched from the MeshCore config API and cached. A small built-in list is used on first run when
  offline.

## Checks

```sh
npm run typecheck
npm test
```

## License

MIT, see [LICENSE](LICENSE).

## Credits

The coverage model, vector tile reader, profile chart and 3D layers are ported from
[map.meshcore.io](https://github.com/meshcore-dev/map.meshcore.io), MIT License, © 2025 Rastislav Vysoky (see `src/renderer/src/lib/coverage/LICENSE`).
