/**
 * Whole sites a room admin can put on a room in one go, as opposed to the one-page templates in pageTemplates.ts.
 *
 * The wiki is written for pages sent over LoRa: short paths (a path takes room in every packet), no %theme line (it
 * would cost ~35 bytes on every page), and one link up to its section at the end. Every page fills its three packets,
 * to show how much a page holds: short lines, so each packet ends close to full, as a page is split between lines. It
 * uses the markdown pages take (tables, numbered steps, `code`, bold, links inside a line). Square brackets mark what
 * an admin should fill in for their own mesh.
 */
export interface SitePage {
  path: string
  source: string
}

export interface SiteTemplate {
  name: string
  description: string
  pages: SitePage[]
}

/** Pages written one after another, each after a line "@ <path>". */
function parseSite(text: string): SitePage[] {
  const pages: SitePage[] = []
  for (const block of text.split(/^@ /m).slice(1)) {
    const nl = block.indexOf('\n')
    pages.push({ path: block.slice(0, nl).trim(), source: block.slice(nl + 1).trim() })
  }
  return pages
}

const WIKI_TEXT = `
@ /
# [Town] Mesh Wiki
Everything about our **LoRa mesh**, in pages small enough to send by radio.
In trouble? Go to [Emergency](/e).
=> /s Start here
=> /r House rules
=> /c Channels
=> /n Our network
=> /g Guides
=> /h Radios and gear
=> /f Troubleshooting
=> /q FAQ
=> /t Glossary
=> /e Emergency
=> /v Events
=> /a About this wiki
---
Each page comes to you over LoRa from our room server, in three packets.
Run by [names]. Last updated [date].

@ /s
# Start here
New to the mesh? Read these **in order**.
Ten minutes, tops, and you'll be on the air by the end.
=> /s/what 1. What MeshCore is
=> /s/need 2. What you need
=> /s/set 3. Match our radio settings
=> /s/name 4. Pick a name
=> /s/hi 5. Say hi
=> /s/dm 6. Send a direct message
=> /s/ch 7. Join a channel
=> /s/sec 8. Privacy basics
Stuck? Just ask in [#help](/c/help), or bring your radio to a [meetup](/v/meet).
=> / Home

@ /s/what
# What MeshCore is
**Open source firmware** for small LoRa radios.
Messages hop radio to radio: no internet, no cell towers, no accounts.
| Role | What it does |
|---|---|
| Companion | Pairs with your phone |
| Repeater | Passes messages on |
| Room server | Keeps our posts |
| Sensor | Sends readings |
Only **repeaters** pass messages on.
They can't read the messages they carry.
=> /s/need Next: what you need

@ /s/need
# What you need
1. A **LoRa radio**, made for [915 MHz]
2. **Companion firmware**: [flash it](/g/fw)
3. The **MeshCore app** on your phone
Radios people here use:
* [Heltec V3]: cheap, small screen
* [T-Beam]: GPS, big battery
* [RAK WisBlock]: sips power
* [T-Deck]: keyboard
Budget about **[$30-60]**.
Get one with a real antenna socket.
Not sure which? See [choosing a radio](/h/pick).
=> /s/set Next: our settings

@ /s/set
# Match our settings
Every radio here must use the **same four settings**, or it hears nothing at all.
1. Open the app's **radio settings**
2. Pick **[USA/Canada]**
3. Or type in [ours](/n/set) by hand
4. Save: the radio restarts
5. Wait a minute, then send an [advert](/g/adv)
Hearing nothing after an hour?
It's almost always one setting off by a digit.
Check all four once more, slowly.
=> /s/name Next: pick a name

@ /s/name
# Pick a name
Your name goes out in **every advert**.
Keep it short, like \`Sam-Hill\` or \`Jo-Bay\`.
* Skip your full name: strangers see it
* Add a place if your name is common
* Avoid names like \`Admin\` or \`Repeater\`
* Emoji cost 4 bytes each
* Shorter fits small screens better
Change it any time in the app.
Others see the new one after your next advert, so send one.
Names needn't be unique.
=> /s/hi Next: say hi

@ /s/hi
# Say hi
Post in **Public**, or log in to this room and leave a note in Chat.
Someone will answer, sooner or later. Try something like:
\`\`\`
Hi, Sam here, new over on the north side.
Anyone hear me?
\`\`\`
No answer? It's often quiet here.
Try in the [evening], when more people are on.
Or ask for a radio check in [#test](/c/test).
Got a reply? You're on the mesh. Welcome!
We're a friendly lot.
=> /s/dm Next: direct messages

@ /s/dm
# Send a direct message
1. Open their contact
2. Type, and send **once**
3. Watch for the [tick](/g/ack)
They show up after their **advert**.
The first DM **floods** the whole mesh.
Later ones go **direct**, on the [path](/t/path) the reply found.
Direct uses much less of the air.
Don't see them? Ask them to send an advert.
Or send yours, so they can DM you.
A DM is encrypted, for their eyes only.
=> /s/ch Next: channels

@ /s/ch
# Join a channel
Add a hashtag channel by its **exact name**, like \`#town\`.
Case matters: \`#Town\` is another channel, with other people in it.
1. In the app, add a channel
2. Pick **hashtag channel**
3. Type the name, with the \`#\`
4. Say hi, or just read along
5. Leave it any time
Start with [#help](/c/help) and [#emergency](/c/emg).
The full list is on [channels](/c).
Keep all your posts short.
=> /s/sec Next: privacy

@ /s/sec
# Privacy basics
* **DMs** are encrypted end to end
* **Channels**: anyone with the key can read
* **Adverts** show your name and key to all
* **Positions** too, if you share
* **Paths** show who carried it
* **Rooms**: people who log in
Nobody else can read your DMs. Not even us.
But people can see **that** you sent one, and when.
Keep secrets off channels.
Round off your [location](/g/loc).
=> /q/who Who can read what

@ /r
# House rules
Short version: **share the air**, and be decent to all.
The mesh is one shared channel. How you use it affects everyone in range.
=> /r/air Share the airtime
=> /r/kind Be kind
=> /r/spam No spam
=> /r/bots Bots and scripts
=> /r/emg Emergencies first
=> /r/law Radio law
Break these and an admin will have a word.
Keep at it and you'll be removed from our rooms.
These change as we grow: [changes](/a/log).
=> / Home

@ /r/air
# Share the airtime
Only one radio can talk at a time.
One radio talking **blocks everyone** near it.
Each repeater on the way uses it again.
* Keep messages short and few
* Flood adverts once a day at most
* Don't resend: it retries for you
* Test in [#test](/c/test), not Public
* Leave timers on their defaults
* Two-person chats go in DMs
A flood through [6] repeaters goes out **[7] times**.
=> /g/air How to use less

@ /r/kind
# Be kind
Everyone here is a neighbour, more or less.
Most of us will meet in person sooner or later.
* **No harassment, slurs or doxxing**
* Don't post others' positions
* Argue in a DM, not in Public
* Help new people
Admins can remove people from rooms.
We'd much rather not.
Problem with someone? Message an [admin](/a/who).
Text loses tone. Assume people mean well.
Don't answer rude with rude.
=> /r House rules

@ /r/spam
# No spam
* No ads or chain messages
* No reposts of other channels
* No long copy-paste text or art
* **Send once**: it retries for you
* One "test" is enough
* Tests go in [#test](/c/test)
* Selling? Use [#swap](/c/swap)
No tick on your message? It may still have arrived.
Read [delivery ticks](/g/ack) before you send it again.
Spam costs air for everyone nearby.
Keep at it and admins step in.
=> /r House rules

@ /r/bots
# Bots
Welcome if they **answer only when asked**.
Ask an admin before you run one.
* Reply in the place it was asked
* One packet per reply
* No timed posts over [once a day]
* Put **Bot** at the end of its name
* Give it a reachable human owner
* Ignore other bots, or they loop
A bot that floods the mesh gets switched off until it's fixed.
Good ones: weather when asked, or replying to test pings.
=> /r House rules

@ /r/emg
# Emergencies first
When someone posts an emergency, **stop chatting**.
1. Don't reply unless you can help
2. Can relay it to [911]? Do it
3. Say so **once**
4. Keep [#emergency](/c/emg) clear
5. Repeater owners: touch nothing for now
When it's over, someone posts **ALL CLEAR**.
Then back to normal.
A real emergency beats any test or chat.
If in doubt, wait an hour.
Know first aid? Say where you are.
=> /e Emergency

@ /r/law
# Radio law
We use a licence-free **ISM band**.
It comes with legal limits on:
* **Power** out of the radio
* **Antenna gain** on top of that
* **Duty cycle**, in some countries
Ours: [the rules for your country, and a link].
A ham licence allows more power, but **no encryption**.
MeshCore encrypts, so that doesn't fit.
Not sure? Keep the defaults, and ask an [admin](/a/who).
Big antenna? Ask first.
=> /t/ism About ISM

@ /c
# Channels
A group chat: anyone with its key can read it all.
=> /c/pub Public, built in
=> /c/hash Hashtag channels
=> /c/priv Private channels
=> /c/new Start a channel
## Ours here
=> /c/town #town
=> /c/wx #weather
=> /c/help #help
=> /c/swap #swap
=> /c/emg #emergency
=> /c/test #test
Names are **case sensitive**.
Busy channels flood: keep posts short.
Tests go in #test only.
Got one to add? Tell an [admin](/a/who).
=> / Home

@ /c/pub
# Public
Every radio has it from the start.
**Anyone can read it**: the key is the same everywhere.
Good for:
* Hellos and "anyone hear me?"
* Finding the nearest repeater
* Pointing to a better channel
Not good for:
* Long chats between two: use a DM
* Tests: use [#test](/c/test)
* Anything you wouldn't say out loud
* Selling: use [#swap](/c/swap)
A post here reaches everyone: keep it short and kind.
=> /c Channels

@ /c/hash
# Hashtag channels
The key is made **from the name**: the first 16 bytes of the SHA-256 of \`#town\`.
Anyone who types it can read and post.
Easy to share, and so **easy to listen in on**.
* \`#town\` and \`#Town\` differ
* So does spelling: \`#twon\`
* Short names are easier to share
For a closed group, use a [private channel](/c/priv) instead.
Nobody owns a hashtag channel, so nobody can be kicked out.
=> /c Channels

@ /c/priv
# Private channels
A **random 16-byte key**: only people you give it to can read along.
1. In the app, add a channel
2. Let it make a key
3. Share it in person, or by DM
4. Or show its QR code for them to scan
Others add it with that key. The name they give it is up to them.
Never post the key in a public channel.
There's no way to change a key.
If it leaks, start a new channel and move everyone.
=> /c Channels

@ /c/new
# Start a channel
1. Pick a **short hashtag** name
2. Check nobody uses it yet
3. Post the name in Public
4. Ask an admin to list it here
Want it closed? Make a [private channel](/c/priv) and share the key.
An empty channel costs nothing, so try one out.
Lowercase is easiest.
If it goes quiet, people remove it.
Good names say what it's for: \`#hikers\`, \`#garden\`.
Tell people in [#town](/c/town) too.
=> /c Channels

@ /c/town
# #town
Local news, events, lost and found, road closures.
[What else people here use it for.]
* Keep it all **local**
* Say where and when
* Selling? Use [#swap](/c/swap)
* Weather? Use [#weather](/c/wx)
\`\`\`
Main St closed till 5pm, crash at Elm
Found: keys at the library
\`\`\`
Repeat **big news** once later in the day, not every hour.
Events go on [events](/v) too.
Found something? Say where it is.
=> /c Channels

@ /c/wx
# #weather
Local conditions and warnings.
Keep it short: **place, what, when**.
\`\`\`
Hilltop: snow, 5 cm, 7am
River Rd: ford flooded, 3pm
\`\`\`
* Warnings: say who issued them
* Don't guess: post what you **see**
* Station bots: [rules](/r/bots)
During a storm, stick to warnings only.
After it passes, post what's closed, flooded or down.
Snow, wind and rain totals are welcome.
One forecast a day is plenty.
=> /c Channels

@ /c/help
# #help
New to MeshCore? **Ask anything** here.
No question is too basic. To get an answer faster, say:
* Your **radio**, like [Heltec V3]
* Its **role**: companion, repeater, room
* What you tried so far
* What happened instead
* Firmware version
* Roughly **where** you are
Then wait: people answer when they look at their phones.
Also see [troubleshooting](/f).
Fixed? Say how, for the next person.
=> /c Channels

@ /c/swap
# #swap
Buy, sell and trade radio gear here.
**Meet in person**, and never send money to strangers.
\`\`\`
SELL Heltec V3 + case, $30, Downtown
WANT 915 MHz collinear, 5 dBi
\`\`\`
* One post per item
* Once a day at most
* Say **sold** when it's gone
* Check the band before you pay
Selling a radio? Say its band and what's flashed on it.
Free stuff is welcome too: say FREE.
No shops or resellers, please.
=> /c Channels

@ /c/emg
# #emergency
Real emergencies and the [weekly check-in](/e/chk) only, please.
Use the [help message](/e/msg) format, so nothing's missed.
* **Call [911] first** if any phone works
* No chat until **ALL CLEAR**
* Can relay to [911]? Say so, once
* Tests go in [#test](/c/test)
Add it now, before you need it.
The name is \`[#emergency]\`.
Drills start with **DRILL**, so nobody panics.
Keep it clear.
=> /e Emergency

@ /c/test
# #test
Pings and radio checks go here, **not in Public**.
One ping is enough. Say where you are:
\`\`\`
test from Main St, 2nd floor, east
\`\`\`
Replies with [SNR](/t/snr) and hops help most.
Testing range? See the [range test](/g/rng) guide.
Got a reply? Thank them, and you're done.
No reply? Try again in ten minutes, not ten seconds.
Or try again from higher ground.
Repeater owners: test yours here too.
=> /c Channels

@ /n
# Our network
How our mesh is set up, where it reaches, and how you can join in.
=> /n/set Radio settings
=> /n/map Coverage
=> /n/rpt Repeaters
=> /n/room Room servers
=> /n/add Add your repeater
=> /n/stat Status: what's down
=> /n/ids Naming things
| Repeaters | [6] |
| Rooms | [2] |
| People | [about 40] |
| Channels | [6] |
| Furthest link | [X km] |
| Pages here | 128 |
| Since | [year] |
Numbers as of [date].
=> / Home

@ /n/set
# Radio settings
Every radio on our mesh uses these:
| Setting | Value |
|---|---|
| Frequency | [910.525] MHz |
| Bandwidth | [62.5] kHz |
| Spreading factor | [7] |
| Coding rate | [5] |
In the app: pick **[USA/Canada]**.
On a repeater or room:
\`set radio [910.525,62.5,7,5]\`
Then \`reboot\`. Check it with \`get radio\`.
Get one wrong and you hear **nothing**, with no error.
=> /t/pre What's a preset?
=> /n Our network

@ /n/map
# Coverage
| Area | Coverage |
|---|---|
| [Downtown] | [good indoors] |
| [North side] | [patchy indoors] |
| [Valley road] | [none yet] |
| [Lakeshore] | [good] |
| [Hills east] | [via Hilltop] |
Good means a handheld in the street reaches a repeater.
Indoors, expect a lot less.
Help us fill the gaps: join a [range day](/v/hunt).
Or post what you hear in [#test](/c/test).
Map last updated: [date].
=> /n Our network

@ /n/rpt
# Repeaters
The radios that carry all our traffic.
Each is someone's own gear on someone's roof.
=> /n/r1 [Hilltop]
=> /n/r2 [Water tower]
=> /n/r3 [Downtown]
=> /n/r4 [North ridge]
=> /n/r5 [Library]
=> /n/r6 [Fire station]
One down? Check [status](/n/stat).
Then tell its owner.
=> /n/add Add yours
Want one near you? See [repeater spots](/g/spot) first.
A map of where they are: [coverage](/n/map).
=> /n Our network

@ /n/r1
# [Hilltop]
| Owner | [name] |
| Place | [where, roughly] |
| Height | [metres above ground] |
| Antenna | [type, dBi] |
| Radio | [board] |
| Power | [solar, battery] |
| Since | [date] |
Our **[main link]** between [town] and [the valley].
If it's down, the two halves can't talk.
Hears: [Water tower](/n/r2), [North ridge](/n/r4).
Visits: [who to ask, and when].
Last visit: [date], [what was done].
=> /n/rpt Repeaters

@ /n/r2
# [Water tower]
| Owner | [name] |
| Place | [where, roughly] |
| Height | [m above ground] |
| Antenna | [type, dBi] |
| Radio | [board] |
| Power | [mains, no battery] |
| Since | [date] |
Covers [the east side and the school].
On [the town's] tower, with permission till [date].
Hears: [Hilltop](/n/r1), [Downtown](/n/r3).
No battery: it goes down in a power cut.
Last visit: [date], [what was done].
=> /n/rpt Repeaters

@ /n/r3
# [Downtown]
| Owner | [name] |
| Place | [where, roughly] |
| Height | [metres above ground] |
| Antenna | [type, dBi] |
| Radio | [board] |
| Power | [mains] |
| Since | [date] |
In a [3rd floor window], facing [north east].
It hears handhelds in the street. Short range, but busy.
Hears: [Water tower](/n/r2), [Library](/n/r5).
If you're downtown, this is most likely your first hop.
Last visit: [date].
=> /n/rpt Repeaters

@ /n/r4
# [North ridge]
| Owner | [name] |
| Place | [where, roughly] |
| Height | [m above ground] |
| Antenna | [type, dBi] |
| Radio | [board] |
| Power | [solar, battery] |
| Since | [date] |
Solar, a long walk from any road.
If it goes down in [January], it may stay down till spring.
Hears: [Hilltop](/n/r1).
It links [the north farms] to the rest of the mesh.
Want to help on a winter visit? Ask [name].
=> /n/rpt Repeaters

@ /n/r5
# [Library]
| Owner | [name] |
| Place | [where, roughly] |
| Height | [metres above ground] |
| Antenna | [type, dBi] |
| Radio | [board] |
| Power | [mains + battery] |
| Since | [date] |
On the roof, by the [north] edge.
To get up there, ask the front desk for [name], [weekdays].
Hears: [Downtown](/n/r3), [Fire station](/n/r6).
Runs about [2 days] on battery if the power goes out.
Last visit: [date].
=> /n/rpt Repeaters

@ /n/r6
# [Fire station]
| Owner | [name] |
| Place | [where, roughly] |
| Height | [m above ground] |
| Antenna | [type, dBi] |
| Radio | [board] |
| Power | [mains + battery] |
| Since | [date] |
It's up here with the fire department's OK.
**Don't** visit without calling [number] first.
Hears: [Library](/n/r5), [Water tower](/n/r2).
On their backup power, so it stays up in most outages.
Last visit: [date].
=> /n/rpt Repeaters

@ /n/room
# Room servers
A room server keeps the last **[32] posts**.
It sends you the ones you missed when you log in.
| Room | What for |
|---|---|
| [This room] | [wiki and notes] |
| [Other room] | [what it's for] |
Guest password: **[hello]**
* Posts: up to about **150 characters**
* Only people logged in see them
* Up to **128 pages**, like this one
* Pages: [zero hop](/t/zero)
=> /g/room Set one up
=> /n Our network

@ /n/add
# Add your repeater
1. Set it up: [guide](/g/rpt)
2. **Change both passwords**
3. Name it our way: [naming](/n/ids)
4. Leave it running a day
5. Check \`neighbors\`
6. Then tell an admin where it is
A repeater in a low spot mostly repeats what others carry.
That doubles the traffic.
A **high, clear** spot helps everyone. Ask first.
We'll help you pick a spot at a [meetup](/v/meet).
Got a roof? Tell us.
=> /n Our network

@ /n/stat
# Status
| Repeater | Status now |
|---|---|
| [Hilltop] | [up, 4.1 V] |
| [Water tower] | [up, mains] |
| [Downtown] | [down since date] |
| [North ridge] | [up, low battery] |
| [Library] | [up, mains] |
| [Fire station] | [moving soon] |
Last checked: **[date]**, by [name].
Outage? Post in [#help](/c/help).
Say which one, and when you last heard it.
Owners fix things when they can: be patient.
=> /n Our network

@ /n/ids
# Naming
**Repeaters**: \`[town]-[place]\`, like \`[AB]-Hill\`.
Then a path reads like a map of town.
**Rooms**: \`[AB]-Room\`, or what it's for.
**Bots**: end in \`Bot\`, like \`[AB]-WxBot\`.
**People**: anything short and friendly works.
Skip your full name: it goes out in every advert.
Long names get cut off on small screens.
Keep them under **[16] characters**.
Renamed it? Send an advert so others update.
=> /n Our network

@ /g
# Guides
For everyone with a radio:
=> /g/pair Pair your phone
=> /g/adv Send an advert
=> /g/path Reset a stuck path
=> /g/ack Delivery ticks
=> /g/loc Share location
=> /g/bat Save battery
=> /g/air Use less airtime
For people running repeaters and rooms:
=> /g/rpt Set up a repeater
=> /g/spot Good repeater spots
=> /g/room Set up a room
=> /g/pwd Change passwords
=> /g/fw Update firmware
=> /g/rng Run a range test
=> / Home

@ /g/pair
# Pair your phone
1. Install the **MeshCore** app
2. Turn the radio on, next to the phone
3. In the app, tap **Connect**
4. Pick your radio
5. Enter the PIN: on its screen, or [123456]
6. Set your [name](/s/name)
7. Set our radio [settings](/n/set)
8. Send an [advert](/g/adv)
A radio pairs with **one phone at a time**.
Stuck? See [phone won't connect](/f/ble).
To switch, disconnect the other phone.
=> /g Guides

@ /g/adv
# Send an advert
An advert tells others your **name and key**.
Then they can add you and DM you.
| Advert | Reaches | When |
|---|---|---|
| Zero hop | Radios in range | Anytime |
| Flood | The whole mesh | Once a day, max |
New here? Send **one flood advert**, then wait a bit.
Others' radios add you as they hear it.
Repeaters send theirs on a timer:
\`set flood.advert.interval [12]\`
In hours: 3 to 168.
=> /g Guides

@ /g/path
# Reset a path
DMs to someone stopped arriving?
**Reset the path.** The next message floods and finds a new route.
Paths can go stale when:
* A repeater on the way goes down
* Either of you moves a lot
* Rain, snow, or new leaves
In the app: open the contact, pick [Reset path].
The next message uses more air.
So don't reset for no reason.
Still failing after a reset? They may be out of range, or off.
=> /g Guides

@ /g/ack
# Delivery ticks
A tick means their radio sent an [ACK](/t/ack), and it made it back.
| You see | It means |
|---|---|
| Tick | Arrived |
| No tick yet | Still trying, so wait |
| Failed | No ACK, even after all retries |
**No tick** may still mean it arrived: ACKs get lost too.
Channel messages get no ACKs, so no ticks.
A tick means arrived, not that it was read.
Failing often? [Reset the path](/g/path).
=> /g Guides

@ /g/loc
# Share location
Adverts can carry a position, typed in by hand or from GPS.
**Anyone who hears one sees it**.
It stays in their contacts.
* Home: round it off a street or two
* Repeater: the real spot helps people plan
* Out and about: only if you need help
On a repeater, type:
\`set lat [..]\` and \`set lon [..]\`
In decimal degrees.
To leave it out: \`set advert.loc none\`
In the app: [where the setting is].
=> /g Guides

@ /g/rpt
# Set up a repeater
1. Flash the **repeater** firmware: [how](/g/fw)
2. Open its serial console over USB
3. \`set radio [910.525,62.5,7,5]\`
4. \`set name [AB]-Hill\`
5. \`password [new]\`
6. \`set guest.password [new]\`
7. \`set lat [..]\` and \`set lon [..]\`
8. \`reboot\`, then \`advert\`
9. After a day, \`neighbors\` lists who it hears
Test it on a kitchen table first.
Then mount it **high**: see [spots](/g/spot).
=> /g Guides

@ /g/spot
# Repeater spots
**Height beats power.** A good spot has:
* A clear view of the horizon, all around
* No metal or other antennas close by
* Sun for a panel, or mains nearby
* A safe way up, for fixes
* An owner who's happy to have it
* Room for a battery box
* Shade for the box
Good spots: water towers, hilltops, silos, tall buildings.
Ask the owner first.
Offer a mention on our [repeater list](/n/rpt).
=> /g Guides

@ /g/room
# Set up a room server
1. Flash the **room server** firmware: [see how](/g/fw)
2. \`set radio [910.525,62.5,7,5]\`
3. \`set name [AB]-Room\`
4. \`password [new]\`
5. \`set guest.password [hello]\`
6. \`reboot\`, then \`advert\`
7. Maybe \`set allow.read.only on\`
8. Then log in from the app
Guest password: read and post.
Admin: can also edit pages.
Read only on: anyone can read.
List it in [room servers](/n/room).
=> /g Guides

@ /g/pwd
# Change passwords
They ship with **known, default passwords**.
Change both, over USB or logged in as admin:
| Type this | For |
|---|---|
| \`password [new]\` | Admin login |
| \`set guest.password [new]\` | Guest |
The two must **differ**, or it says no.
* Write the admin one down
* Keep it somewhere safe
* Share the guest one only where it's meant
* Lost the admin one? Get a USB cable
* New ones every year
=> /g Guides

@ /g/fw
# Update firmware
1. Note your settings, like \`get radio\`
2. Open the **web flasher** in Chrome or Edge
3. Pick your board and its **role**
4. Flash over USB
5. Don't unplug it while it runs
6. Check \`ver\` after
7. Set things again if lost
Do repeaters **while you can reach them**.
Read the release notes first, for what changed.
A working repeater beats any new features.
=> flasher.meshcore.co.uk Web flasher
=> /g Guides

@ /g/bat
# Save battery
The biggest drains first:
| Uses most | Try |
|---|---|
| GPS | Off when you don't move |
| Screen | Dim it, short timeout |
| TX power | Lower, if heard well |
| Old cell | Replace it, recycle it |
nRF52 boards last days on a charge.
ESP32 boards, more like one.
A repeater mostly listens, all day.
\`powersaving on\` beats lowering its TX power.
Cold drains cells fast: keep it in a pocket.
=> /g Guides

@ /g/rng
# Range test
1. One radio **stays put**, up high
2. The other moves around
3. Ping every few hundred metres
4. Note where replies stop coming
5. Note the [SNR](/t/snr) there
6. Share what you found in [#test](/c/test)
Above 0 dB SNR is a solid link.
Below -7 at SF7, it's the edge.
Bring a friend, a notebook and a pen.
Write down the place, SNR and hops.
Hills and buildings matter more than distance.
=> /n/map Coverage

@ /g/air
# Use less airtime
* **Short messages**: one packet, not three
* **Zero hop** adverts on most days
* **Flood** adverts once a day, at most
* **DMs** go direct once a path is known
* **Don't resend** while it retries
* **Test** in one place, just once
Our mesh has [6] repeaters.
A flood from you can go out **[7] times**.
Once from you, then once from each repeater.
A direct DM: once per hop on its path.
=> /g Guides

@ /h
# Hardware
From a pocket radio to a solar repeater on a windy hill.
=> /h/pick Choosing a radio
=> /h/ant Antennas
=> /h/apos Antenna placement
=> /h/coax Coax cables
=> /h/batt Batteries
=> /h/sun Solar power
=> /h/box Enclosures
=> /h/mast Masts
=> /h/gnd Lightning
=> /h/car In the car
Ask in [#help](/c/help) before buying.
Someone may have spares to lend.
Most gear here came from [where].
Always check the band first.
=> / Home

@ /h/pick
# Choosing a radio
Pick by what you'll use it for:
| For | Look for |
|---|---|
| Hiking | Screen, GPS, battery |
| Phone only | Small |
| Solar | An nRF52 |
| Home base | An antenna socket |
* **nRF52** ([RAK4631]): days per charge
* **ESP32** ([Heltec V3]): cheap, thirstier
Check it's sold for **our band**: [915 MHz].
Buy two: one to carry, one to try as a repeater.
Ask at a [meetup](/v/meet).
=> /h Hardware

@ /h/ant
# Antennas
It's the cheapest range upgrade.
**Never transmit without one**: it can damage the radio.
| Antenna | Gain | Use |
|---|---|---|
| Stock stub | ~2 dBi | To start |
| 1/4 wave | ~3 dBi | Handheld |
| Collinear | 5-8 dBi | Fixed, flat |
Get one tuned for **our band**.
* Keep it **vertical**
* SMA and RP-SMA don't mix
* More gain isn't always better: it flattens the pattern
* Hills? Less gain.
=> /h Hardware

@ /h/apos
# Antenna placement
**Vertical, high, clear of metal.**
Every wall in the way costs range.
| Spot | Expect |
|---|---|
| Pocket | Poor |
| Dashboard | Fair |
| Window | Good |
| Roof | Best |
* A hand's width from walls
* Upstairs beats downstairs
* Your body blocks signal
* Hold it up high, not at your hip
* Some windows have metal film: try another
* Outside beats inside, every time, by a lot
=> /h Hardware

@ /h/coax
# Cables
Thin coax loses a lot at our 900 MHz.
**Every 3 dB lost halves your power.**
| Cable | Loss per 10 m |
|---|---|
| RG174 | ~9 dB |
| RG58 | ~5 dB |
| LMR-240 | ~2.5 dB |
| LMR-400 | ~1.3 dB |
Keep runs short. Seal the joints.
Better: the radio in a box at the antenna.
Then only USB or a power cable runs down the mast.
Each connector loses a little bit too.
Tape and seal every outdoor joint.
=> /h Hardware

@ /h/batt
# Batteries
* Use **protected** cells
* Keep them cool
* Retire any that **swell**
* Charge lithium above **freezing**
| Type | Good for |
|---|---|
| 18650 | Handhelds, repeaters |
| LiPo pouch | Small cases |
| LiFePO4 | Solar, safer |
Check **polarity** before you plug in.
Battery plugs aren't all wired the same.
A reversed one can kill a board for good.
Store cells half charged, somewhere cool.
=> /h Hardware

@ /h/sun
# Solar
Size it for **winter**, not summer.
| Board | Draw | Per day |
|---|---|---|
| nRF52 | ~15 mA | ~1.3 Wh |
| ESP32 | ~100 mA | ~9 Wh |
Panel: **3-5x** the daily use.
Battery: **3+ cloudy days**.
ESP32: \`powersaving on\` cuts the draw.
Tilt the panel steep, for the winter sun.
Even a little shade cuts its output a lot.
Use a solar charger with a low-voltage cutoff.
Snow? Clear it, or tilt it steeper.
=> /h Hardware

@ /h/box
# Enclosures
A sealed box, **cables entering from below**.
Add a vent plug so it doesn't collect water.
* Use **cable glands**, not hot glue
* Light colours run cooler in summer
* Antenna goes **outside** the box
* A drip loop on every cable outside
* Silica gel, changed each visit
Metal boxes block signal, so avoid them.
Label it with an owner and a contact.
IP65 or better, and check the seals each year.
=> /h Hardware

@ /h/mast
# Masts
Brace for the worst wind you've seen.
**Ask before using a roof.**
Stay well clear of power lines.
* Guy it over [3 m], three ways
* Two people over [6 m]
* Check it after storms
* Don't drill roofs you don't own
A falling mast hurts people.
If unsure, keep it short.
Stainless or galvanised parts only.
UV-rated cable ties only: plain ones go brittle.
Leave room to lower it for any repairs.
=> /h Hardware

@ /h/gnd
# Lightning
Ground the mast, properly.
Put a **surge arrestor** on the coax.
Don't climb with a storm near.
* Bond to the building's ground
* Follow local code: [link]
* Short, straight, thick ground wire
* Unplug coax indoors before storms
A direct hit kills the gear regardless.
Grounding protects the **house and people**.
Not sure how? Ask an electrician. It's cheap next to a fire.
Thunder? Get down.
=> /h Hardware

@ /h/car
# In the car
A **roof antenna** beats one inside.
The car body blocks signal.
* Mag-mount, cable under the seal
* Power from a USB socket
* Unplug when parked for a long time
* **Don't type while driving**
* Heat kills batteries: not on the dash
Moving around changes your paths.
DMs may need a [path reset](/g/path).
Parked on a hill, a car radio can reach far.
Great for our [range days](/v/hunt), too.
=> /h Hardware

@ /f
# Troubleshooting
Most problems are **settings, antenna, or range**.
Check those first.
=> /f/none I see no messages
=> /f/tick No delivery ticks
=> /f/rpt Can't reach a repeater
=> /f/ble Phone won't connect
=> /f/batt Battery drains fast
=> /f/rng Range is poor
=> /f/login Can't log in
=> /f/time Wrong times
Still stuck? Ask in [#help](/c/help).
Bring it to a [meetup](/v/meet): fresh eyes help.
Say what you've tried.
=> / Home

@ /f/none
# I see no messages
Go down the list, in order:
1. **Antenna** on and tight?
2. Settings match [ours](/n/set)?
3. All four of them, exactly?
4. Send a **flood advert**
5. Ask in [#test](/c/test) who hears you
6. Try outside, or from higher up
7. Bring it to a [meetup](/v/meet)
Most of the time it's step 2.
Adverts but no channel? Check its name.
New radio? It may be set for another region.
=> /f Troubleshooting

@ /f/tick
# No delivery ticks
The [ACK](/t/ack) didn't get back.
That doesn't always mean the message was lost.
1. Wait: the radio **retries** itself
2. **Reset the path**
3. Try again, once
4. Check when you last heard them
5. Ask on a channel
Often a repeater hears them, but not you.
A link needs both ends to reach.
Their radio may be off, or out of battery.
Keeps happening? See [poor range](/f/rng).
=> /f Troubleshooting

@ /f/rpt
# Can't reach a repeater
1. Check your [settings](/n/set)
2. Send a flood advert
3. Log in again from the app
4. Wait: it may be hops away
5. Check its [status](/n/stat)
6. Ask someone near it to try theirs
Logging in needs a path **both ways**.
You hear it, it can't hear you?
Your antenna is the weak end.
Repeaters hear better: they sit high, with good antennas.
Try: get higher, or get nearer.
=> /f Troubleshooting

@ /f/ble
# Phone won't connect
1. Forget the radio in Bluetooth settings
2. Close and restart the app
3. Pair again, with the [PIN](/g/pair) shown
One phone at a time: another phone may have it.
Android: allow the app **Nearby devices**.
And **Location**, or it can't scan for radios.
Still nothing? Restart the radio too.
Keep it close by while pairing.
iPhone: allow Bluetooth for the app in Settings.
=> /f Troubleshooting

@ /f/batt
# Battery drains fast
| Cause | Fix |
|---|---|
| GPS on | Off when still |
| Bright screen | Dim it, time out |
| Old cell | Replace it |
| Cold | Keep it in a pocket |
ESP32 boards use more than nRF52 ones.
Several times more.
A fresh cell should last [a day] on a [Heltec V3].
Much less? The cell may be old, or fake.
A charger that measures capacity will tell you.
See [save battery](/g/bat).
=> /f Troubleshooting

@ /f/rng
# Poor range
* **Raise** the antenna
* Use a **tuned** one
* Away from metal
* Indoors? A [window](/h/apos)
* Hold it up
* Antenna **tight**?
Compare with a friend: same spot, same time.
Theirs hears more? Then it's your gear.
If not, it's the place.
A [repeater](/n/add) may fix it.
Leaves in summer cost range too.
Indoors and in cars, expect much less.
[SNR](/t/snr) shows how near the edge you are.
=> /f Troubleshooting

@ /f/login
# Can't log in
* Check the **password**
* It's **case sensitive**
* Send a flood advert
* Then try again
Login needs a path **both ways**.
A wrong password gets **no answer at all**.
It looks just like being out of range.
Logged in, but no posts?
Wait: they come one at a time.
Password changed? Ask an admin for the new one.
Read-only login? You can read, not post.
Ask for the guest password.
=> /f Troubleshooting

@ /f/time
# Wrong times
Your radio's clock stamps your messages.
The app sets it **when you connect**.
Repeaters and rooms drift, or reset on reboot.
1. Log in as admin
2. Send \`clock\` to see its time
3. Send \`clock sync\` to set it from yours
A room with a wrong clock stamps posts wrong.
Check it again after every power cut.
\`clock sync\` only moves it forward.
A clock that's ahead needs its owner's help.
=> /f Troubleshooting

@ /q
# FAQ
The questions we hear the most, with short answers.
=> /q/free Is it free?
=> /q/lic Do I need a licence?
=> /q/net Does it need internet?
=> /q/who Who can read my messages?
=> /q/far How far does it reach?
=> /q/hops How many hops can it take?
=> /q/mt Does it talk to Meshtastic?
=> /q/gps Do I need GPS?
=> /q/cost What does it cost?
=> /q/page What are these pages?
Yours isn't here? Just ask in [#help](/c/help).
=> / Home

@ /q/free
# Is it free?
**Yes, after the radio.**
The firmware is open source, MIT licence.
Airtime costs nothing.
* No subscription fee
* No account
* No SIM or data plan
* Nobody can switch it all off
You pay for the gear: a radio, an antenna, maybe solar.
See [what it costs](/q/cost).
Repeaters are paid for by the people who run them.
Want to give back? Put a [repeater](/n/add) up high.
Or lend someone a roof.
=> /q FAQ

@ /q/lic
# Do I need a licence?
**Not on the ISM band**, within your region's limits.
| Use | Licence needed |
|---|---|
| Our default settings | No |
| More power | A ham licence, usually |
A ham licence allows more power, but **no encryption**.
MeshCore encrypts DMs and channels, always.
Unsure? See [radio law](/r/law).
A ham can still use MeshCore, just within ISM rules like the rest of us.
Rules differ by country.
=> /q FAQ

@ /q/net
# Does it need internet?
**No.** Radios talk to each other directly.
Repeaters pass messages on.
Your phone talks only to your own radio.
It keeps working when:
* The power's out, on batteries
* Phone networks are down
* You're out of coverage
Some link meshes over the internet.
Nothing **here** needs it.
Your phone can be in flight mode, with Bluetooth on.
That's what makes it handy in storms.
Text only.
=> /q FAQ

@ /q/who
# Who can read my messages?
It depends where:
| Sent to | Who can read it |
|---|---|
| DM | Only you and them |
| Public | Anyone at all |
| Hashtag | Anyone with the name |
| Private | Anyone with the key |
| Room | People logged in |
Repeaters can't read what they pass along.
Anyone can see **that** you sent something.
Paths show which repeaters carried it.
Adverts show your name, and position if set.
=> /q FAQ

@ /q/far
# How far does it reach?
| Between | Typical range |
|---|---|
| Two handhelds in our town | [1-3 km] |
| Hilltop to hilltop | [10-50+ km] |
| Via repeaters | The whole mesh |
Height matters more than power.
Hills, buildings and trees cut it most.
Our record: **[X km]**, [where].
LoRa needs line of sight, more or less.
Water and open fields help; leaves and walls hurt.
To go further, add a [repeater](/n/add).
=> /q FAQ

@ /q/hops
# How many hops?
A path holds 64 bytes.
So it depends on the path hash size:
| Hash | Max hops |
|---|---|
| 1 byte | 64 |
| 2 bytes | 32 |
| 3 bytes | 21 |
Each hop adds delay and airtime.
Set it on a repeater, for 1 byte:
\`set path.hash.mode 0\`
Use \`1\` or \`2\` for 2 or 3 bytes.
Bigger hashes mix up fewer of our repeaters.
We rarely go past [5] hops here.
Floods stop at \`flood.max\` hops, set per repeater.
=> /q FAQ

@ /q/mt
# Does it talk to Meshtastic?
**No.** Both use LoRa radios, but the protocols differ entirely.
| What | MeshCore | Meshtastic |
|---|---|---|
| Repeats | Repeaters | Most nodes |
| Max hops | 64 | 7 |
| Radios | Same | Same |
Many radios can run either.
You pick by what you flash.
Switching means a new key, and new contacts.
If they share a frequency, each is noise to the other.
Some people carry one of each.
=> /q FAQ

@ /q/gps
# Do I need GPS?
**No.** It sets your position and clock.
The app can do both from your phone.
GPS helps if you:
* Want to show up on maps
* Run a repeater nobody visits often
* Go hiking, and want to be found
It costs a lot of battery, too.
Turn it off when you don't need it.
Indoors, GPS often can't get a fix.
A fix can take minutes after power on.
No GPS? Set your position in the app, or not at all.
=> /q FAQ

@ /q/cost
# What does it cost?
| Thing | Roughly |
|---|---|
| Radio | [$25-60] |
| Antenna | [$15-40] |
| Case | [$5-20] |
| Solar kit | [$30-80] |
| Repeater | [$80-150] |
Start with a radio and its stock antenna.
Upgrade the antenna first: it does more than a new radio.
Prices: [year].
Watch the band: listings mix up 433, 868, 915.
Used gear: try [#swap](/c/swap).
A repeater costs the most, but everyone shares it.
=> /q FAQ

@ /q/page
# What are these pages?
They all live on a **room server**.
It sends them by LoRa, up to 3 packets each.
* You ask by path, like \`/q/page\`
* The room answers **only you**
* Zero hop: in range of it only
* Seen it? A check is one packet
Admins write them in [markdown](/a/edit).
See [how big](/a/size).
Pages are plain text with a little markdown: no pictures.
MeshCore Manager keeps a copy to read offline.
=> /q FAQ

@ /t
# Glossary, A to Z
=> /t/ack ACK
=> /t/adv Advert
=> /t/air Airtime
=> /t/bw Bandwidth
=> /t/ch Channel
=> /t/comp Companion
=> /t/cr Coding rate
=> /t/dbm dBm
=> /t/duty Duty cycle
=> /t/fld Flood
=> /t/hop Hop
=> /t/ism ISM
=> /t/key Keys
=> /t/lora LoRa
=> /t/path Path
=> /t/pre Preset
=> /t/rpt Repeater
=> /t/room Room
=> /t/rssi RSSI
=> /t/sf Spreading factor
=> /t/snr SNR
=> /t/txp TX power
=> /t/zero Zero hop
=> / Home

@ /t/ack
# ACK
A short reply: your message **arrived**.
DMs get them. Channel messages don't.
* Your radio waits for one back
* No ACK? It tries again
* It's tiny: a 4-byte checksum
* It comes back along the DM's path
* So it can get lost on the way too
No ACK means "don't know", not "lost".
See [delivery ticks](/g/ack).
Rooms ACK posts too, so you know they got it.
An ACK is sent only once, and isn't ACKed back.
=> /t Glossary

@ /t/adv
# Advert
A packet with a radio's **name and key**.
Maybe its position too.
It's how radios find each other.
| Kind | Reaches |
|---|---|
| Zero hop | Radios in range |
| Flood | The whole mesh |
Adverts are **signed**: nobody can fake yours.
Send your own: here's [how](/g/adv).
Repeaters send one on a timer.
Each one carries a timestamp: older ones are ignored.
Your radio adds the sender, if set to.
=> /t Glossary

@ /t/air
# Airtime
How long a packet holds the channel.
At [SF7, 62.5 kHz]:
| Packet | Airtime |
|---|---|
| ACK | ~0.07 s |
| Short DM | ~0.15 s |
| Page packet | ~0.55 s |
| Biggest packet | ~0.8 s |
Higher [SF](/t/sf) takes longer.
Each repeater that passes it on uses the same again.
A full flood through 3 repeaters: over 3 s of air.
Duty limits count airtime: [duty cycle](/t/duty).
So keep messages short.
=> /t Glossary

@ /t/bw
# Bandwidth
How wide a signal is.
**Narrower** hears weaker signals, but sends slower.
| kHz | Airtime |
|---|---|
| 62.5 | 2x |
| 125 | 1x |
| 250 | 0.5x |
| 500 | 0.25x |
Halving it gains about **3 dB**, a little more range.
Ours is [62.5] kHz.
Every radio here must match, exactly.
Narrow needs a steady crystal; cheap ones drift.
Cold mornings can make it worse.
Most boards cope just fine at [62.5] kHz.
=> /t Glossary

@ /t/ch
# Channel
A group chat with a **shared key**.
Anyone with the key can read and post.
| Kind | Key |
|---|---|
| Public | Same everywhere |
| Hashtag | From the name |
| Private | Random, shared |
Channel messages **flood** the mesh.
They get no [ACK](/t/ack).
See [channels](/c).
Names on channel posts aren't checked: anyone can type any name.
For a sure sender, use a DM.
Missed it? It's gone for good.
=> /t Glossary

@ /t/comp
# Companion
A radio paired to your **phone**.
It's how you send and read messages.
* Bluetooth, USB, or Wi-Fi
* Keeps contacts and channels
* Keeps your keys
* Holds messages for your phone
* **Doesn't repeat**
Your identity lives on the radio.
A new phone, same radio: still you.
Leave it on: it catches DMs while your phone sleeps.
Some have a keyboard and screen, and need no phone.
Like the [T-Deck].
=> /t Glossary

@ /t/cr
# Coding rate
Extra bits for **error correction**.
More survives noise, but takes longer.
| CR | Extra airtime |
|---|---|
| 5 (4/5) | +25% |
| 6 (4/6) | +50% |
| 7 (4/7) | +75% |
| 8 (4/8) | +100%, double |
We use [5], the lightest.
Higher helps in noise, but slows everyone down.
It's written 5 to 8, or 4/5 to 4/8: same thing.
Radios can decode any CR, but we keep to one.
Distance hurts more than noise.
=> /t Glossary

@ /t/dbm
# dBm
Power on a log scale.
**+3 dB doubles it**, +10 dB is ten times.
| dBm | Power |
|---|---|
| 0 | 1 mW |
| 10 | 10 mW |
| 20 | 100 mW |
| 22 | 160 mW |
| 27 | 500 mW |
| 30 | 1 W |
Our radios top out at **22 dBm**.
Antenna gain adds on top: 22 dBm into 3 dBi is 25 dBm EIRP.
-120 dBm is a millionth of a millionth of a mW.
LoRa still hears it.
That's why 3 dB here or there matters less than height.
=> /t Glossary

@ /t/duty
# Duty cycle
The share of time a radio may transmit.
Some regions cap it by law.
| Duty | Per hour |
|---|---|
| 1% | 36 s |
| 10% | 6 min |
| 100% | No limit |
On a repeater or room, set it with:
\`set dutycycle [100]\`
The radio keeps to it by **waiting** after each one it sends.
Check yours: \`get dutycycle\`.
Europe often caps at 1% or 10%, by sub-band.
[Ours: no cap / 1% / 10%].
Busy repeaters lag.
=> /t Glossary

@ /t/fld
# Flood
Every repeater that hears it **sends it on**.
So it spreads across the whole mesh, hop by hop.
* Each repeater sends it **once** only
* Each adds itself to the path
* \`set flood.max\` caps how many hops
Replies come back **direct**.
They follow the path that the flood found.
Floods find people when no path is known.
Channel messages and flood adverts always flood.
Each costs air at every repeater.
=> /t Glossary

@ /t/hop
# Hop
One repeater along the way.
Through two repeaters is **two hops**.
Straight to them is [zero](/t/zero).
| Hops | Feels like |
|---|---|
| 0-1 | Instant |
| 2-4 | A second or two |
| 5+ | Several seconds |
Every hop **adds airtime**.
Fewer, higher repeaters beat many low ones.
Each repeater waits a moment before passing it on.
The wait is random, so two don't collide.
Paths can hold up to 64 hops.
=> /t Glossary

@ /t/ism
# ISM band
Radio bands anyone may use **without a licence**, within limits.
| Band | Where, mostly |
|---|---|
| 902-928 MHz | US, Canada |
| 915-928 MHz | Australia, NZ |
| 863-870 MHz | Europe, UK |
| 433 MHz | Some places |
Ours: **[915] MHz**.
Radios are built for one band.
An 868 radio on 915 works poorly, if at all.
The antenna must match the band too.
Check the listing and label before you buy.
=> /t Glossary

@ /t/lora
# LoRa
Long range, low power radio.
Slow, but it decodes **below the noise**.
* From Semtech, the chip maker
* In chips like the **SX1262**
* A few hundred bytes a second
* Speed traded for range, by [SF](/t/sf)
LoRa is just the radio part.
MeshCore is the firmware on top of it.
It does routing, keys and messages.
LoRaWAN is something else: gateways and servers.
We don't use it.
Same chips, though.
=> /t Glossary

@ /t/path
# Path
The list of repeaters a DM goes through.
Learned from the reply to a [flood](/t/fld).
* Each repeater: **1 to 3 bytes** of its key
* Up to 64 bytes: [hops](/q/hops)
* Your radio keeps one per contact
A repeater on it goes down?
Messages fail. [Reset the path](/g/path).
Short paths are fast. Long ones still work, slowly.
Paths are learned again after a reset.
No path yet? The message floods.
=> /t Glossary

@ /t/pre
# Preset
A named set of four radio settings:
* The frequency, in MHz
* [Bandwidth](/t/bw)
* [Spreading factor](/t/sf)
* [Coding rate](/t/cr)
Ours: **[USA/Canada]**, in the app.
See our [settings](/n/set).
Everyone has to use the same one.
Another preset hears **nothing** from us.
Presets differ by region and change over time.
Pick ours, even if another sounds faster.
Custom? Type all four in by hand.
=> /t Glossary

@ /t/key
# Keys
Your **public key** is your identity.
Others use it to encrypt DMs to you.
Keep the private key just to yourself.
* Made on the radio
* Its first bytes are in [paths](/t/path)
* It signs all your adverts
Erase the radio, get a **new key**.
Then everyone must add you again.
Keys are 32 bytes. Paths use the first 1 to 3.
Repeaters keep theirs too: \`get public.key\`.
Back it up before you erase it.
=> /t Glossary

@ /t/rpt
# Repeater
A radio that **forwards packets**.
Usually high up, often on solar.
* Floods and direct messages
* Doesn't read what it passes on
* Has an admin login for settings
* \`neighbors\` lists the repeaters it hears
One good repeater on a hill can link a town.
See [ours](/n/rpt).
Phones and companions don't repeat: only repeaters do.
That keeps the traffic down.
Guest login: read its status, no changes.
=> /t Glossary

@ /t/room
# Room server
Keeps posts for people who **log in**.
Like a tiny bulletin board.
This one also serves pages.
* Keeps the last [32] posts
* Sends what you missed when you log in
* Guest password: read and post
* Admin password: manage it, edit pages
See [our rooms](/n/room).
With \`allow.read.only\` on, anyone can read.
Each post is up to about 150 characters.
Old posts drop off as new ones come in.
=> /t Glossary

@ /t/rssi
# RSSI
Received signal strength, in dBm.
Nearer to 0 is stronger.
| RSSI | Means |
|---|---|
| -60 | Loud |
| -90 | Good |
| -110 | Weak |
| -120 | Near the floor |
It counts noise too, so loud isn't always clear.
[SNR](/t/snr) tells you more about the link.
Chargers add noise.
Each 6 dB is about double, or half, the distance in open air.
Better antennas raise it; so does height.
Weak ones fail more.
=> /t Glossary

@ /t/sf
# Spreading factor
Each step up **doubles the airtime** used.
It also hears about 2.5 dB weaker signals.
| SF | Airtime | Gain |
|---|---|---|
| 7 | 1x | - |
| 8 | 2x | +2.5 dB |
| 9 | 4x | +5 dB |
| 10 | 8x | +7.5 dB |
| 11 | 16x | +10 dB |
| 12 | 32x | +12.5 dB |
We use [7] here.
Fast, so the air stays free for everyone.
Higher SFs reach further, but every radio must match.
SF12 takes seconds per packet.
=> /t Glossary

@ /t/snr
# SNR
Signal to noise ratio, in dB.
**Above 0 is comfortable.**
LoRa still decodes below it:
| SF | Lowest SNR |
|---|---|
| 7 | -7.5 dB |
| 8 | -10 dB |
| 9 | -12.5 dB |
| 10 | -15 dB |
| 11 | -17.5 dB |
| 12 | -20 dB |
At SF7, a reading of **+3** leaves about 10 dB to spare.
SNR is the best single sign of a good link.
Watch it on a [range test](/g/rng).
Below that floor, nothing gets through at all.
=> /t Glossary

@ /t/txp
# TX power
How hard a radio transmits, in [dBm](/t/dbm).
More drains the battery.
**Height helps more.**
* +6 dB: about 2x range, in the open
* On a repeater: \`set tx [22]\`
* Check it with \`get tx\`
* Stay inside your region's legal limit
Close link? Turn it down and save battery.
Doubling power gives about 1.4x range in open air.
Raising the antenna a few metres often does more.
And that costs nothing.
=> /t Glossary

@ /t/zero
# Zero hop
Sent only to radios **in range** of yours.
No repeater passes it on to others.
* Zero-hop adverts reach **nearby** radios only
* One packet's airtime, in total
* It shows who hears you directly
These pages travel zero hop.
To load them, be **in range of the room**.
Out of range? You won't get them, even through repeaters.
Zero hop is quiet: it can't flood the mesh.
So it's polite to use.
=> /t Glossary

@ /e
# Emergency
**Call [911] first** if you can.
The mesh is only a backup.
=> /e/now Right now
=> /e/msg Help message
=> /e/chk Weekly check-ins
=> /e/pwr Power outage
=> /e/kit Go-kit
=> /e/info Local contacts
## Before you need it
* Add [#emergency](/c/emg)
* Keep the radio **charged**
* Know who near you is on
* Write our [settings](/n/set) on paper
* Know where the nearest repeater is
* Read these pages once, now
=> / Home

@ /e/now
# Right now
1. **Call [911]** now, if any phone works
2. If not, post a [help message](/e/msg)
3. Post it in [#emergency](/c/emg), or Public
4. Stay put if it's safe
5. Keep the radio on and near
6. **Answer questions**
7. Post **ALL CLEAR** when it's over
No reply? Get higher.
Head toward [Hilltop](/n/r1), send again.
Save battery: screen dim, GPS off.
Text is slow: keep each message short and clear.
=> /e Emergency

@ /e/msg
# Help message
Start with **HELP**, then:
1. **Where**: road, landmark, or grid
2. **Who**: how many, any hurt
3. **What** happened, briefly
4. **Need**: what would help most
\`\`\`
HELP Oak Rd bridge. 2 people,
1 hurt leg. Car in the ditch, no fire.
Need a tow truck and a medic.
\`\`\`
Send it **once**, then wait a minute.
No reply? Move higher, send again.
Others: relay it to [911] if you can, and say so.
=> /e Emergency

@ /e/chk
# Check-ins
**[Sunday 7pm]** on [#emergency](/c/emg).
Your name and OK. It proves the mesh works.
\`\`\`
Sam-Hill OK, Oak St, 2 hops, SNR 4
\`\`\`
* One check-in each
* No replies needed, just listen
* Can't post? Try outside, or higher
* Net control posts a count after
* Late is fine
Why bother? It shows who's on, and which paths work.
If a real emergency comes, we know who can relay.
Net control: [name].
=> /e Emergency

@ /e/pwr
# Power outage
* Solar repeaters **keep running**
* Dim your screen, shorten its timeout
* Turn off GPS for now
* Check in **once an hour**
* Charge from a car, or a power bank
* Phone: low power mode on
Repeaters on mains only go down with the power.
Check [which ones](/n/stat).
Report what works in [#emergency](/c/emg).
Say which repeaters you can still hear.
Long outage? Check in at [8am and 8pm].
=> /e Emergency

@ /e/kit
# Go-kit
* Radio and a **spare antenna**
* A charged **power bank**
* Cables for the radio and phone
* Our radio [settings](/n/set), on paper
* Our [contacts](/e/info), on paper
* A map with our [repeaters](/n/rpt)
* A small solar panel, if you have one
Check it all twice a year.
Charge the bank, test the radio.
Keep it in one bag, by the door.
Add water, a torch and first aid too.
It's not all radio.
=> /e Emergency

@ /e/info
# Local contacts
| Who | Contact |
|---|---|
| Emergency | [911], call first |
| Non-emergency | [number] |
| Shelter | [place, address] |
| Hospital | [place, number] |
| Power cuts | [number] |
| Road info | [number or site] |
| Mesh admin | [name] |
Write all these down too.
Your phone may be dead when you need them.
Keep a copy in your [go-kit](/e/kit).
Numbers checked: [date].
Wrong? Tell us.
=> /e Emergency

@ /v
# Events
Come meet the people behind the names.
=> /v/meet Meetup
=> /v/net Weekly net
=> /v/hunt Range day
=> /v/past Past events
## Next up
| When | What |
|---|---|
| [Date] | [Meetup, library] |
| [Date] | [Range day, north] |
Want to run something else?
Message an [admin](/a/who).
Events are free and open to anyone.
No radio yet? Come anyway: we'll lend one.
Dates change: check [#town](/c/town) the week before.
=> / Home

@ /v/meet
# Meetup
| When | [First Saturday, 10am] |
| Where | [place] |
| Bring | Radio, cable, questions |
* New here? We'll get you on the mesh
* Building a repeater? Bring it
* Spare parts table: take or leave
No need to RSVP, just come.
A note in [#town](/c/town) helps us plan.
We flash radios, test antennas and swap tips.
Coffee's on [whoever], usually.
Can't make it? There's a [weekly net](/v/net).
=> /v Events

@ /v/net
# Weekly net
**[Sunday 7pm]** on [#emergency](/c/emg).
1. Net control opens: **NET OPEN**
2. Check in once, short
3. Name, place, OK or not
4. No chatter while it's open
5. Count, then **NET CLOSED**
It takes about [15 min], from start to end.
Missed it? There's always next week.
It's practice for the real thing, and a mesh health check.
Net control: [name], or whoever opens it.
Want to run it? Ask.
=> /e/chk Check-ins

@ /v/hunt
# Range day
**[Date]**: we spread out over [area].
We log who hears whom from where, and the [SNR](/t/snr).
1. Meet at [place], at [time]
2. Get a spot on the map
3. Ping from each spot, twice
4. Note replies, SNR and hops
5. Back by [time] to compare
Bring a charged radio.
And a better [antenna](/h/ant), if you have one.
Results go on the [coverage](/n/map) page.
Drivers and hikers welcome.
=> /n/map Coverage

@ /v/past
# Past events
| Date | What we did, where |
|---|---|
| [Date] | [what happened] |
| [Date] | [what happened] |
| [Date] | [what happened] |
| [Date] | [what happened] |
| [Date] | [what happened] |
| [Date] | [what happened] |
Photos and notes: [where].
Ran one? Add it here, too.
Our first range day found [what].
The first meetup had [N] people; now it's [M].
Ideas for next time? Tell an [admin](/a/who).
=> /v Events

@ /a
# About this wiki
=> /a/who Who looks after it
=> /a/edit How to edit a page
=> /a/size How big a page can be
=> /a/log What changed, and when
128 pages on a [room server](/t/room) at [place].
They come over LoRa, but only when you ask.
Each fits in **three packets**: about 420 bytes.
Found a mistake? Tell an [admin](/a/who).
No internet was used to bring you this page.
Built with MeshCore Manager's wiki template.
=> / Home

@ /a/who
# Who runs it
Admins: **[names]**.
Message one, or post in [#help](/c/help).
| Admin | Looks after |
|---|---|
| [Name] | [Wiki, rooms] |
| [Name] | [Repeaters] |
| [Name] | [Events] |
Want to help? Message any one of us.
We need people who can write, climb, or answer questions.
Admins are volunteers: give us a day or two to reply.
We don't own the mesh. Nobody does.
We just keep the pages and rooms tidy.
=> /a About

@ /a/edit
# How to edit
Admins log in here in **MeshCore Manager**.
Then press **Edit**. Pages take simple markdown:
| You type | You get |
|---|---|
| \`**bold**\` | **bold** |
| \`*italic*\` | *italic* |
| \`[text](/page)\` | a link |
| \`1. item\` | a numbered list |
| \`- item\` | a bullet |
| \`# Title\` | a heading |
| \`> text\` | a quote |
| \`---\` | a line |
Short lines pack better.
The editor counts bytes for you.
=> /a About

@ /a/size
# How big a page is
| What | Size |
|---|---|
| Per packet | ~140 bytes of text |
| Per page | 3 packets |
| Most per page | ~420 bytes |
| Pages per room | [128] |
| Packet airtime | [~0.5 s] |
Every page here is **full**: three packets each.
Each packet waits for an ACK back.
So a page takes a few seconds.
Seen it before? A check is **one packet**.
Paths go in every packet: short ones leave more room.
=> /a About

@ /a/log
# Changes
Newest last.
| Date | What changed |
|---|---|
| [Date] | Started from the MeshCore Manager wiki |
| [Date] | [What changed, who] |
| [Date] | [What changed] |
| [Date] | [What changed] |
Edited a page? Then add a line here, please.
The date, the page, and what changed.
Keep lines short: this page fills up too.
When it's full, drop the oldest lines.
Big changes? Post in [#town](/c/town) as well.
=> /a About
`

export const WIKI: SiteTemplate = {
  name: 'Wiki',
  description: 'A wiki for your mesh: start here, rules, channels, network, guides, glossary and more',
  pages: parseSite(WIKI_TEXT),
}

export const SITE_TEMPLATES: SiteTemplate[] = [WIKI]
