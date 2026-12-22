/**
 * Whole sites a room admin can put on a room in one go, as opposed to the one-page templates in pageTemplates.ts.
 *
 * The wiki is written for pages sent over LoRa: 32 pages, as many as a room keeps, at short paths (a path takes room in
 * every packet), with no %theme line (it would cost ~35 bytes on every page). It links to the room's forum at /b, which
 * the room makes itself, so the wiki holds no page there. Every page fills its three packets, to show how much a page
 * holds: short lines, so each packet ends close to full, as a page is split between lines. It uses the markdown pages
 * take (tables, numbered steps, `code`, bold, links inside a line). Square brackets mark what an admin should fill in.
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
=> /a About and events
=> /b Forum
---
Every page comes over LoRa from our room server, in three packets.
Run by [names]. Last updated [date].

@ /s
# Start here
New here? Ten minutes, and you'll be on the air.
**MeshCore**: open source firmware for LoRa radios.
Messages hop radio to radio.
No internet, no cell towers, no accounts.
Only the **repeaters** pass them on.
## What you need
1. A **LoRa radio** for [915 MHz]: [which](/h)
2. **Companion firmware**: [flash it](/g/fw)
3. The **MeshCore app** on your phone
Budget about **[$30-60]**.
=> /s/set Next: match our settings

@ /s/set
# Match our settings
Every radio here must use the **same four settings**.
Or it hears nothing at all.
1. [Pair your phone](/g/pair) with it
2. Open the app's **radio settings**
3. Pick **[USA/Canada]** from the list
4. Or type in [ours](/n/set) by hand
5. Save: the radio restarts
6. Send a flood [advert](/g/adv)
Hearing nothing after an hour? A setting is off.
Check all four, slowly.
=> /s/use Next: your first messages

@ /s/use
# Your first messages
**Name**: short, like \`Sam-Hill\` or \`Jo-Bay\`.
It goes out in every advert.
Skip your full name: strangers can see it.
**Say hi** in Public, or log in to this room.
Then post in the [forum](/b), or Chat.
**DMs**: open their contact, type, and send **once**.
Watch for the [tick](/g/ack).
**Channels**: add one by its exact name.
Case matters: \`#town\` isn't \`#Town\`.
Ours are all on [channels](/c).

@ /r
# House rules
Short version: **share the air**, and be decent.
Only one radio talks at a time.
Each repeater sends it again.
* Emergencies first
* Keep your messages short and few
* Flood adverts once a day at most
* Send once: the radio retries for you
* Test in \`#test\`, never in Public
* No ads, chain messages or long pastes
* **No harassment, slurs or doxxing**
* Bots answer only if asked
Break them and an [admin](/a) steps in.

@ /c
# Channels
A group chat: anyone with its key can read it.
| Kind | Key |
|---|---|
| Public | Same everywhere |
| Hashtag | Made from the name |
| Private | Random, shared by hand |
## Ours
| Channel | For |
|---|---|
| \`#town\` | News, lost and found |
| \`#help\` | Questions, any level |
| \`#test\` | Pings, radio checks |
| \`#swap\` | Buy, sell, trade |
| \`[#emergency]\` | Real ones only |
Names are case sensitive. See [rules](/r).

@ /n
# Our network
How our mesh is set up, where it reaches, and how to join.
=> /n/set Radio settings
=> /n/rpt Repeaters
=> /n/add Add your repeater
=> /n/stat Status and coverage
=> /n/room Rooms and the forum
| Repeaters | [6] |
| Rooms | [2] |
| People | [about 40] |
| Channels | [5] |
| Furthest link | [X km] |
| Highest site | [X m] |
| Since | [year] |
Numbers as of [date].
Numbers wrong? Tell an [admin](/a).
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
On a repeater or room, by USB or logged in as admin:
\`set radio [910.525,62.5,7,5]\`
Then \`reboot\`. Check it with \`get radio\`.
One wrong and you hear **nothing**, with no error.
=> /n Our network

@ /n/rpt
# Repeaters
They carry all our traffic, each on someone's roof.
| Name | Site | Powered by |
|---|---|---|
| [Hilltop] | [ridge] | [solar] |
| [Water tower] | [east side] | [mains only] |
| [Downtown] | [3rd floor] | [mains, UPS] |
| [North ridge] | [far north farms] | [solar] |
| [Library] | [roof] | [mains] |
| [Fire station] | [mast] | [backup] |
[Hilltop] is the **main link** across town.
=> /n/stat What's down

@ /n/stat
# Status and coverage
As of [date], [name].
| Repeater | Status |
|---|---|
| [Hilltop] | [up, 4.1 V] |
| [Downtown] | [down since date] |
| [North ridge] | [low battery] |
| Others | [up, no trouble] |
## Coverage
| Area | Coverage |
|---|---|
| [Downtown] | [good indoors] |
| [North side] | [patchy] |
| [Valley road] | [none yet] |
Good: a handheld in the street gets through.
Outage? Tell us in the [forum](/b).

@ /n/room
# Rooms and the forum
A room server keeps posts for people who **log in**.
Guest password: **[hello]**
* **Chat**: the last [32] posts
* **[Forum](/b)**: topics and replies
* **Pages**: up to 32, like this one
Forum posts are up to 120 bytes.
Old topics go when it's full.
Chat comes to you when you log in.
Forum topics load when you open them.
Pages and the forum load only near the room.
=> /g/room Set one up

@ /n/add
# Add your repeater
1. Set it up: [guide](/g/rpt)
2. **Change both passwords**
3. Name it our way: \`[AB]-Place\`
4. Leave it running for a day
5. Check \`neighbors\`
6. Tell an admin where it is
A repeater in a low spot mostly repeats what others carry.
That just doubles the traffic.
A **high, clear** spot helps everyone.
Ask the owner first, and offer them a mention here.
We'll help you pick a spot at a [meetup](/a).

@ /g
# Guides
For anyone with a radio:
=> /g/pair Pair your phone
=> /g/adv Adverts and paths
=> /g/ack Delivery ticks
=> /g/air Save battery and air
For people running repeaters and rooms:
=> /g/rpt Set up your own repeater
=> /g/room Set up a room server
=> /g/fw Update a radio's firmware
=> /n/add Add yours to our list
=> /h/out Outdoor builds
Stuck? Ask in the [forum](/b) or \`#help\`.
Bring it to a [meetup](/a): fresh eyes help.

@ /g/pair
# Pair your phone
1. Install the **MeshCore** app
2. Turn the radio on, by the phone
3. In the app, tap **Connect**
4. Pick your radio
5. Enter its PIN: on its screen, or [123456]
6. Set your name and our [settings](/n/set)
7. Send an [advert](/g/adv), so others see you
A radio pairs with **one phone at a time**.
Android: allow **Nearby devices** and **Location**.
Won't pair? Forget it in Bluetooth, restart.

@ /g/adv
# Adverts and paths
An advert sends your **name and key**.
| Advert | Reaches | When |
|---|---|---|
| Zero hop | Radios in range | Anytime |
| Flood | The whole mesh | Once a day |
Your first DM to someone **floods**.
The reply finds a [path](/t).
Later DMs go direct: less air.
DMs stopped arriving? **Reset the path**.
It's in their contact. The next DM floods again.
On repeaters: \`set flood.advert.interval [12]\`

@ /g/ack
# Delivery ticks
A tick: their radio sent an **ACK**, and it made it back.
| You see | What it means |
|---|---|
| Tick | It arrived |
| No tick yet | Still trying: wait |
| Failed | No ACK, even after retries |
No tick may still mean it arrived.
ACKs get lost on the way too.
Channel messages get no ACKs, so no ticks.
A tick means arrived, not read.
Failing often? [Reset the path](/g/adv).
Or ask who hears you.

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
Then mount it **high**: [outdoors](/h/out).
=> /g Guides

@ /g/room
# Set up a room server
1. Flash the **room server** firmware: [how](/g/fw)
2. \`set radio [910.525,62.5,7,5]\`
3. \`set name [AB]-Room\`
4. \`password [new]\`
5. \`set guest.password [hello]\`
6. \`reboot\`, then \`advert\`
7. Maybe \`set allow.read.only on\`
Guest: can read and post.
Admin: also edit pages, tidy the forum.
The two passwords must differ.
Write the admin one down somewhere safe.
List it on [rooms](/n/room).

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
A working repeater beats new features.
=> flasher.meshcore.co.uk Web flasher
=> /g Guides

@ /g/air
# Save battery and airtime
| Uses most | Try this |
|---|---|
| GPS | Off when you aren't moving |
| Screen | Dim it, and a short timeout |
| TX power | Lower, if heard well |
| Old cell | Replace it soon |
nRF52 boards last days. ESP32s, about one.
Repeaters: \`powersaving on\`.
**Air**: keep messages short, and send once.
Zero-hop adverts on most days.
A flood through [6] repeaters goes out [7] times.
=> /g Guides

@ /h
# Choosing a radio
| For | Look for |
|---|---|
| Hiking | Screen, GPS, big battery |
| Phone only | Small |
| Solar repeater | An nRF52 board |
| Home base | A real antenna socket |
* **nRF52** ([RAK4631]): sips power, days per charge
* **ESP32** ([Heltec V3]): cheap, but thirstier
Check it's sold for **our band**: [915 MHz].
Use **protected** cells, and check plug polarity.
Next: [antennas](/h/ant), [outdoors](/h/out).

@ /h/ant
# Antennas
The cheapest range upgrade there is.
**Never transmit without one**: it can kill the radio.
| Antenna | Gain | Use |
|---|---|---|
| Stock stub | ~2 dBi | Getting started, tests |
| 1/4 wave | ~3 dBi | Handhelds and cars |
| Collinear | 5-8 dBi | Fixed sites, flat land |
* Keep it vertical, [high](/h/out), clear of metal
* SMA, RP-SMA don't mix
* Thin coax loses a lot at 900 MHz
* Hilly? Less gain spreads wide

@ /h/out
# Outdoor builds
**Solar**: size it for winter.
Panel: 3-5x the daily use.
Battery: 3 cloudy days.
| Board | Draw | Per day |
|---|---|---|
| nRF52 | ~15 mA | ~1.3 Wh |
| ESP32 | ~100 mA | ~9 Wh |
**Box**: sealed, with cables in from below.
Put the [antenna](/h/ant) outside it.
**Mast**: guy it over [3 m].
Keep it clear of power lines.
**Lightning**: ground the mast.
Surge arrestor on the coax.
Put your name on it.

@ /f
# Troubleshooting
## I see no messages
1. Is the **antenna** on, and tight?
2. Settings match [ours](/n/set)?
3. All four of them, exactly right?
4. Send a **flood advert**, then wait
5. Ask in \`#test\` who can hear you
6. Try it outside, or from higher up
7. Or bring it to a [meetup](/a)
Most of the time it's step 2 or 3.
New radio? It may be set for another region.
Adverts but no channel? Check its name.
=> /f/more More fixes

@ /f/more
# More fixes
**No tick**: wait for the retries first.
Then [reset the path](/g/adv) to them.
**Can't log in**: passwords are case sensitive.
A wrong one gets **no answer at all**.
It looks just like you're out of range.
**Pages won't load**: get in direct range of this room.
They never go through repeaters.
**Wrong times**: as admin, send \`clock sync\`.
It only moves the clock forward.
=> /g/air Battery drains

@ /q
# FAQ
**Is it free?** Yes, after the radio itself.
No subscription, no SIM card, no account.
**Licence?** Not on the ISM band, within its limits.
Ham licences allow more power, but **no encryption**.
**Internet?** No. Radios talk to each other.
Text only.
**How far?** In town: [1-3 km].
**Meshtastic?** Same radios, a different protocol.
**GPS?** Not needed: the app can set your position.
=> /q/who Who can read my messages?

@ /q/who
# Who can read what
| Sent to | Who can read it |
|---|---|
| DM | Only you and them |
| Public | Anyone |
| Hashtag | Anyone with the name |
| Private | Anyone you gave the key |
| Room, forum | Only people who log in |
Repeaters can't read the messages they pass on.
Nor can we.
But anyone can see **that** you sent something.
And when, and the [path](/t) it took.
Adverts show your name, and your position if set.

@ /t
# Glossary
**ACK**: a reply saying your DM arrived.
**Advert**: a radio's name and key, signed.
**Companion**: a radio paired to your phone.
**Flood**: sent on by every repeater that hears it.
**Hop**: one repeater along the way.
**Path**: the list of repeaters a DM goes through.
**Preset**: a named set of radio settings.
**Repeater**: passes packets on.
**Zero hop**: only radios in range hear it.
=> /t/num Radio numbers

@ /t/num
# Radio numbers
| Spreading factor | Airtime | Lowest SNR |
|---|---|---|
| 7 | 1x | -7.5 dB |
| 8 | 2x | -10 dB |
| 9 | 4x | -12.5 dB |
| 10 | 8x | -15 dB |
| 12 | 32x | -20 dB |
**Bandwidth**: halve it for ~3 dB.
**SNR**: above 0 is comfortable.
**RSSI**: nearer 0 is louder.
**dBm**: each +3 dB doubles the power.
22 dBm is 160 mW: the most our radios do.
**Coding rate**: 5 is the lightest, +25% air.
=> /t Glossary

@ /e
# Emergency
**Call [911] first** if any phone works.
The mesh is only a backup.
1. Post a help message in \`[#emergency]\`
2. Stay put if it's safe
3. Keep the radio on, close, and answer questions
4. Post **ALL CLEAR** when it's over
Start with **HELP**, then: where, who, what, need.
\`\`\`
HELP Oak Rd bridge. 2 people, 1 hurt.
Car in the ditch. Need a tow, a medic.
\`\`\`
No reply? Get higher, send again.
=> /e/prep Be ready
=> / Home

@ /e/prep
# Be ready
* Add \`[#emergency]\` now
* Keep the radio charged
* Our radio [settings](/n/set), on paper
* Know where the nearest repeater is
**Check-in**: [Sunday 7pm], in \`[#emergency]\`.
**Go-kit**: radio, a spare antenna, power bank.
**Outage**: solar repeaters keep on going.
| Who | Contact |
|---|---|
| Emergency | [911] |
| Shelter | [place] |
| Hospital | [number] |
| Mesh admin | [name] |
=> /e Emergency

@ /a
# About and events
Admins: **[names]**, all volunteers.
Message any of us, or post in the [forum](/b).
## Events
| When | What, where |
|---|---|
| [First Sat, 10am] | Meetup, [place] |
| [Sunday 7pm] | Weekly net |
| [Date] | Range day, [area] |
No radio yet? Come anyway: we lend them.
## This wiki
32 pages on our room server at [place].
Three packets each, about 420 bytes.
Admins edit them in **MeshCore Manager**.
=> / Home
`

export const WIKI: SiteTemplate = {
  name: 'Wiki',
  description: 'A wiki for your mesh in 32 pages: start here, rules, channels, network, guides, glossary, emergency',
  pages: parseSite(WIKI_TEXT),
}

export const SITE_TEMPLATES: SiteTemplate[] = [WIKI]
