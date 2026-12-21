/**
 * Whole sites a room admin can put on a room in one go, as opposed to the one-page templates in pageTemplates.ts.
 *
 * The wiki is written for pages sent over LoRa: short paths (a path takes room in every packet), most pages in one
 * packet so they load in one round trip, no %theme line (it would cost ~35 bytes on every page), and one link up to its
 * section at the end. It uses the markdown pages take (tables, numbered steps, `code`, bold, links inside a line), and
 * some pages fill all three packets to show how much a page holds. Square brackets mark what an admin should fill in
 * for their own mesh.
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
Everything about our **LoRa mesh**, in pages small enough to send by radio. In trouble? Go to [Emergency](/e).
=> /s Start here
=> /r House rules
=> /c Channels
=> /n Our network
=> /g Guides
=> /h Hardware
=> /f Troubleshooting
=> /q FAQ
=> /t Glossary
=> /e Emergency
=> /v Events
=> /a About this wiki

@ /s
# Start here
New to the mesh? Read these **in order**. Ten minutes, tops.
=> /s/what What MeshCore is
=> /s/need What you need
=> /s/set Match our settings
=> /s/name Pick a name
=> /s/hi Say hi
=> /s/dm Send a direct message
=> /s/ch Join a channel
=> /s/sec Privacy basics
=> / Home

@ /s/what
# What MeshCore is
**Open firmware** for small LoRa radios. Messages hop radio to radio: no internet, no cell towers, no accounts.
| Role | What it does |
|---|---|
| Companion | Pairs with your phone |
| Repeater | Passes messages on |
| Room server | Keeps posts, like this wiki |
Repeaters pass messages on **without reading them**.
=> /s/need Next: what you need

@ /s/need
# What you need
1. A **LoRa radio** for [915 MHz], like a [Heltec V3, T-Beam or RAK WisBlock]
2. **Companion firmware**, from the [web flasher](/g/fw)
3. The **MeshCore app** on your phone
=> /s/set Next: our settings

@ /s/set
# Match our settings
Every radio here must use the **same frequency, bandwidth, SF and CR**, or it hears nothing at all.
In the app's radio settings, pick **[USA/Canada]** or type in [ours](/n/set).
=> /s/name Next: pick a name

@ /s/name
# Pick a name
Your name goes out in **every advert**. Keep it short, like \`Sam-Hill\`, and skip your full name.
=> /s/hi Next: say hi

@ /s/hi
# Say hi
Post in **Public**, or log in to this room and leave a note in Chat. Someone will answer.
=> /s/dm Next: direct messages

@ /s/dm
# Send a direct message
The first one **floods**. Once a reply comes back, later ones go **direct** on a [path](/t/path).
=> /s/ch Next: channels

@ /s/ch
# Join a channel
Add a hashtag channel by its **exact name**, like \`#town\`. Case matters: \`#Town\` is another channel.
=> /s/sec Next: privacy

@ /s/sec
# Privacy basics
* **DMs** are encrypted end to end
* **Channels** can be read by anyone with the name or key
* **Adverts** show your name, and your position if you share it
=> /q/who Who can read what

@ /r
# House rules
Short version: **share the air** and be decent.
=> /r/air Share the airtime
=> /r/kind Be kind
=> /r/spam No spam
=> /r/bots Bots
=> /r/emg Emergencies first
=> /r/law Radio law
=> / Home

@ /r/air
# Share the airtime
One radio talking **blocks everyone** near it, and every repeater that passes it on uses the air again.
* Keep messages short
* Flood adverts rarely: once a day is plenty
* Don't resend: the mesh retries for you
=> /g/air How to use less

@ /r/kind
# Be kind
Everyone here is a neighbour. **No harassment, slurs or doxxing.** Admins can remove people from rooms.
=> /r House rules

@ /r/spam
# No spam
No ads, chain messages or reposts. **Send once**: the mesh retries for you.
=> /r House rules

@ /r/bots
# Bots
Welcome if they **answer only when asked**. Ask an admin before you run one.
=> /r House rules

@ /r/emg
# Emergencies first
When someone posts an emergency, **stop chatting** until it's handled.
=> /e Emergency

@ /r/law
# Radio law
Licence-free **ISM band**, within limits on **power**, **antenna gain** and **duty cycle**. Ours: [rules].
=> /t/ism About ISM

@ /c
# Channels
=> /c/pub Public
=> /c/hash Hashtag channels
=> /c/priv Private channels
=> /c/new Start a channel
## Ours
=> /c/town #town
=> /c/wx #weather
=> /c/help #help
=> /c/swap #swap
=> /c/emg #emergency
=> /c/test #test
=> / Home

@ /c/pub
# Public
Every radio has it from the start, and **anyone can read it**. Fine for hellos, not secrets.
=> /c Channels

@ /c/hash
# Hashtag channels
The key is made **from the name**: the first 16 bytes of the SHA-256 of \`#town\`.
So anyone who types the same name can read and post.
For a closed group, use a [private channel](/c/priv).
=> /c Channels

@ /c/priv
# Private channels
A **random 16-byte key**, so only people you give it to can read along.
Share it in person, by DM, or as a link or QR code from the app. Never in a public channel.
=> /c Channels

@ /c/new
# Start a channel
1. Pick a **short hashtag** name
2. Post it in Public
3. Ask an admin to list it here
=> /c Channels

@ /c/town
# #town
Local news, events, lost and found. [What else people use it for.]
=> /c Channels

@ /c/wx
# #weather
Conditions and warnings. Keep it short: **place, what, when**. \`Hilltop: snow, 5 cm, 7am\`
=> /c Channels

@ /c/help
# #help
New to MeshCore? **Ask anything** here. No question is too basic.
=> /c Channels

@ /c/swap
# #swap
Buy, sell and trade gear. **Meet in person**, and never send money to strangers.
=> /c Channels

@ /c/emg
# #emergency
Real emergencies and the [weekly check-in](/e/chk) only. See [help message](/e/msg).
=> /e Emergency

@ /c/test
# #test
Pings and radio checks go here, **not in Public**. One ping is enough.
=> /c Channels

@ /n
# Our network
=> /n/set Radio settings
=> /n/map Coverage
=> /n/rpt Repeaters
=> /n/room Room servers
=> /n/add Add your repeater
=> /n/stat Status
=> /n/ids Naming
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
On a repeater or room, type \`set radio [910.525,62.5,7,5]\` in its console, then \`reboot\`.
Get one wrong and you hear **nothing**, with no error.
=> /t/pre What's a preset?
=> /n Our network

@ /n/map
# Coverage
| Area | Coverage |
|---|---|
| [Downtown] | [good] |
| [North side] | [patchy indoors] |
| [Valley road] | [none yet] |
Help fill the gaps: join a [range day](/v/hunt).
=> /n Our network

@ /n/rpt
# Repeaters
=> /n/r1 [Hilltop]
=> /n/r2 [Water tower]
=> /n/r3 [Downtown]
=> /n/r4 [North ridge]
=> /n/r5 [Library]
=> /n/r6 [Fire station]
=> /n/add Add yours
=> /n Our network

@ /n/r1
# [Hilltop]
| Owner | [name] |
| Height | [m above ground] |
| Antenna | [type, dBi] |
| Power | [solar/mains] |
[What it covers, and anything to know.]
=> /n/rpt Repeaters

@ /n/r2
# [Water tower]
| Owner | [name] |
| Height | [m above ground] |
| Antenna | [type, dBi] |
| Power | [solar/mains] |
=> /n/rpt Repeaters

@ /n/r3
# [Downtown]
| Owner | [name] |
| Height | [m above ground] |
| Antenna | [type, dBi] |
| Power | [solar/mains] |
=> /n/rpt Repeaters

@ /n/r4
# [North ridge]
| Owner | [name] |
| Height | [m above ground] |
| Antenna | [type, dBi] |
| Power | [solar/mains] |
=> /n/rpt Repeaters

@ /n/r5
# [Library]
| Owner | [name] |
| Height | [m above ground] |
| Antenna | [type, dBi] |
| Power | [solar/mains] |
=> /n/rpt Repeaters

@ /n/r6
# [Fire station]
| Owner | [name] |
| Height | [m above ground] |
| Antenna | [type, dBi] |
| Power | [solar/mains] |
=> /n/rpt Repeaters

@ /n/room
# Room servers
| Room | For |
|---|---|
| [This room] | [wiki and notes] |
| [Other room] | [what it's for] |
Guest password: **[hello]**
=> /g/room Set one up
=> /n Our network

@ /n/add
# Add your repeater
1. Set it up: [guide](/g/rpt)
2. **Change both passwords**
3. Tell an admin its name, place and antenna
=> /n Our network

@ /n/stat
# Status
| Repeater | Status |
|---|---|
| [Hilltop] | [up] |
| [Water tower] | [up] |
| [Downtown] | [down since date] |
Report outages in [#help](/c/help).
=> /n Our network

@ /n/ids
# Naming
**Repeaters**: \`[town]-[place]\`, like \`[AB]-Hill\`, so a path reads like a map.
**People**: anything short.
=> /n Our network

@ /g
# Guides
=> /g/pair Pair your phone
=> /g/adv Send an advert
=> /g/path Reset a path
=> /g/ack Delivery ticks
=> /g/loc Share location
=> /g/rpt Set up a repeater
=> /g/spot Repeater spots
=> /g/room Set up a room
=> /g/pwd Change passwords
=> /g/fw Update firmware
=> /g/bat Save battery
=> /g/rng Range test
=> /g/air Use less airtime
=> / Home

@ /g/pair
# Pair your phone
1. Install the **MeshCore** app
2. Turn the radio on, next to the phone
3. In the app, tap **Connect** and pick it
4. Enter the PIN: on its screen, or [123456]
5. Set your [name](/s/name) and our [settings](/n/set)
6. Send an [advert](/g/adv) so others see you
Stuck? See [phone won't connect](/f/ble).
=> /g Guides

@ /g/adv
# Send an advert
| Advert | Reaches | Send it |
|---|---|---|
| Zero hop | Radios in range | Anytime |
| Flood | The whole mesh | Once a day at most |
=> /g Guides

@ /g/path
# Reset a path
DMs to someone stopped arriving? **Reset the path.** The next message floods and finds a new route.
=> /g Guides

@ /g/ack
# Delivery ticks
A tick means their radio sent an [ACK](/t/ack). **No tick** may still mean it arrived: ACKs get lost too.
=> /g Guides

@ /g/loc
# Share location
Adverts can carry a position, by hand or GPS. **Anyone who hears one sees it**, so round it off.
=> /g Guides

@ /g/rpt
# Set up a repeater
1. Flash **repeater** firmware: [how](/g/fw)
2. Open its console over USB
3. \`set radio [910.525,62.5,7,5]\`
4. \`set name [AB]-Hill\`
5. \`password [new]\`
6. \`set guest.password [new]\`
7. \`set lat [..]\` and \`set lon [..]\`
8. \`reboot\`, then \`advert\`
9. After a day, \`neighbors\` lists who it hears
Then mount it **high**: see [spots](/g/spot).
=> /g Guides

@ /g/spot
# Repeater spots
**Height beats power.** Look for:
* A clear view of the horizon
* Distance from metal and other antennas
* Sun for a panel, or mains nearby
* An owner who's happy to have it
=> /g Guides

@ /g/room
# Set up a room
1. Flash **room server** firmware: [how](/g/fw)
2. \`set radio [910.525,62.5,7,5]\`
3. \`set name [AB]-Room\`
4. \`password [new]\`
5. \`set guest.password [hello]\`
6. \`reboot\`, then \`advert\`
List it in [room servers](/n/room).
=> /g Guides

@ /g/pwd
# Change passwords
They ship with **known passwords**. Change both:
\`password [new]\`
\`set guest.password [new]\`
=> /g Guides

@ /g/fw
# Update firmware
1. Note your settings: \`get radio\`
2. Open the **web flasher** in Chrome
3. Pick your board and its **role**
4. Flash over USB and don't unplug it
5. Check \`ver\`, then set things again
Do repeaters **while you can reach them**.
=> flasher.meshcore.co.uk Web flasher
=> /g Guides

@ /g/bat
# Save battery
| Uses most | Try |
|---|---|
| GPS | Off when you don't move |
| Screen | Dim it, short timeout |
| TX power | Lower, if you're heard well |
| Old cell | Replace it |
=> /g Guides

@ /g/rng
# Range test
1. One radio **stays put**, one moves
2. Ping from the moving one every few hundred metres
3. Note where replies stop, and the [SNR](/t/snr) there
4. Share it in [#test](/c/test)
Above 0 dB SNR is solid. Below -7 at SF7, it's the edge.
=> /n/map Coverage

@ /g/air
# Use less airtime
* **Short messages**: one packet, not three
* **Few flood adverts**: zero hop is often enough
* **DMs once a path is known** go direct
* **Don't resend** while it retries
=> /g Guides

@ /h
# Hardware
=> /h/pick Choosing a radio
=> /h/ant Antennas
=> /h/apos Antenna placement
=> /h/coax Cables
=> /h/batt Batteries
=> /h/sun Solar
=> /h/box Enclosures
=> /h/mast Masts
=> /h/gnd Lightning
=> /h/car In the car
=> / Home

@ /h/pick
# Choosing a radio
| For | Look for |
|---|---|
| Hiking | Screen, GPS, big battery |
| Phone only | Small, Bluetooth |
| Solar repeater | nRF52: sips power |
| Home base | Antenna socket, USB power |
Check it's sold for **our band**: [915 MHz].
=> /h Hardware

@ /h/ant
# Antennas
The cheapest range upgrade. **Never transmit without one**: it can damage the radio.
| Antenna | Gain | Use |
|---|---|---|
| Stock stub | ~2 dBi | To start |
| 1/4 wave whip | ~3 dBi | Handheld |
| Collinear | 5-8 dBi | Fixed, flat |
Tuned for **our band**, or most of the power is lost.
=> /h Hardware

@ /h/apos
# Antenna placement
**Vertical, high, clear of metal.** A window helps, a roof more. Every wall in the way costs range.
=> /h Hardware

@ /h/coax
# Cables
Thin coax loses a lot at 900 MHz. **Every 3 dB lost halves your power.**
| Cable | Loss per 10 m |
|---|---|
| RG174 | ~9 dB |
| RG58 | ~5 dB |
| LMR-240 | ~2.5 dB |
| LMR-400 | ~1.3 dB |
Keep runs short and seal the joints.
=> /h Hardware

@ /h/batt
# Batteries
* Use **protected** cells; keep them cool
* Retire any cell that **swells**
* Charge lithium above **freezing**
=> /h Hardware

@ /h/sun
# Solar
Size it for **winter**, not summer.
| Board | Draw | Per day |
|---|---|---|
| nRF52 | ~15 mA | ~1.3 Wh |
| ESP32 | ~100 mA | ~9 Wh |
Panel: **3-5x** the daily use. Battery: enough for **3+ cloudy days**.
=> /h Hardware

@ /h/box
# Enclosures
A sealed box, **cable entry pointing down**, and a vent plug so it doesn't collect water.
=> /h Hardware

@ /h/mast
# Masts
Brace for the worst wind you've seen. **Ask before using a roof**, and stay well clear of power lines.
=> /h Hardware

@ /h/gnd
# Lightning
Ground the mast, put a **surge arrestor** on the coax, and don't climb when a storm is near.
=> /h Hardware

@ /h/car
# In the car
A **roof antenna** beats one inside. Power it from USB, and don't type while driving.
=> /h Hardware

@ /f
# Troubleshooting
=> /f/none I see no messages
=> /f/tick No delivery ticks
=> /f/rpt Can't reach a repeater
=> /f/ble Phone won't connect
=> /f/batt Battery drains fast
=> /f/rng Poor range
=> /f/login Can't log in
=> /f/time Wrong times
=> / Home

@ /f/none
# I see no messages
Go down the list:
1. **Antenna** on and tight?
2. Settings match [ours](/n/set), all four?
3. Send a **flood advert**
4. Ask in [#test](/c/test) if anyone hears you
5. Still nothing? Try outside, or from higher up
6. Bring it to a [meetup](/v/meet)
Most of the time it's step 2.
=> /f Troubleshooting

@ /f/tick
# No delivery ticks
The [ACK](/t/ack) didn't get back. **Reset the path** and try again. They may be out of range.
=> /f Troubleshooting

@ /f/rpt
# Can't reach a repeater
Check your settings, send a flood advert, log in again. It may be down: [status](/n/stat).
=> /f Troubleshooting

@ /f/ble
# Phone won't connect
1. Forget the radio in Bluetooth settings
2. Restart the app
3. Pair again, with the [PIN](/g/pair)
One phone at a time: another may have it.
=> /f Troubleshooting

@ /f/batt
# Battery drains fast
GPS and a bright screen use most, and old cells fade. See [save battery](/g/bat).
=> /f Troubleshooting

@ /f/rng
# Poor range
* **Raise** the antenna
* Use a **tuned** one
* Get away from metal
* Indoors, a [window](/h/apos)
=> /f Troubleshooting

@ /f/login
# Can't log in
* Check the **password** with an admin
* It needs a path **both ways**: flood advert, then retry
=> /f Troubleshooting

@ /f/time
# Wrong times
Your radio's clock stamps your messages. The app sets it **when you connect**, or GPS does.
=> /f Troubleshooting

@ /q
# FAQ
=> /q/free Is it free?
=> /q/lic Do I need a licence?
=> /q/net Does it need internet?
=> /q/who Who can read my messages?
=> /q/far How far does it reach?
=> /q/hops How many hops?
=> /q/mt Does it talk to Meshtastic?
=> /q/gps Do I need GPS?
=> /q/cost What does it cost?
=> /q/page What are these pages?
=> / Home

@ /q/free
# Is it free?
The firmware is **open source** and the airtime costs nothing. You pay for the radio.
=> /q FAQ

@ /q/lic
# Do I need a licence?
**Not on the ISM band**, within your region's limits. Check local rules if unsure: [radio law](/r/law).
=> /q FAQ

@ /q/net
# Does it need internet?
**No.** Radios talk to each other directly.
=> /q FAQ

@ /q/who
# Who can read my messages?
| Sent to | Who can read it |
|---|---|
| DM | You and them |
| Public | Anyone |
| Hashtag | Anyone with the name |
| Private channel | Anyone with the key |
| Room | People logged in |
=> /q FAQ

@ /q/far
# How far does it reach?
| Between | Typical |
|---|---|
| Handhelds in town | [1-3 km] |
| Hill to hill | [10-50+ km] |
| Through repeaters | The whole mesh |
Height matters more than power.
=> /q FAQ

@ /q/hops
# How many hops?
A path holds 64 bytes, so it depends on the path hash size:
| Hash | Max hops |
|---|---|
| 1 byte | 64 |
| 2 bytes | 32 |
| 3 bytes | 21 |
Each hop adds delay and airtime.
=> /q FAQ

@ /q/mt
# Does it talk to Meshtastic?
**No.** Both use LoRa, but the protocols differ.
=> /q FAQ

@ /q/gps
# Do I need GPS?
**No.** It only sets your position and clock, and the app can do both.
=> /q FAQ

@ /q/cost
# What does it cost?
| Thing | Roughly |
|---|---|
| Radio | [$25-60] |
| Better antenna | [$15-40] |
| Solar kit | [$30-80] |
=> /q FAQ

@ /q/page
# What are these pages?
They live on a **room server**, which sends them over LoRa in up to 3 packets. See [how big](/a/size).
=> /q FAQ

@ /t
# Glossary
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
=> /t/lora LoRa
=> /t/path Path
=> /t/pre Preset
=> /t/key Keys
=> /t/rpt Repeater
=> /t/room Room
=> /t/rssi RSSI
=> /t/sf Spreading factor
=> /t/snr SNR
=> /t/txp TX power
=> /t/zero Zero hop

@ /t/ack
# ACK
A short reply saying a message **arrived**. DMs get them, channel messages don't.
=> /t Glossary

@ /t/adv
# Advert
A packet with a radio's **name, key** and maybe position. How radios find each other.
=> /t Glossary

@ /t/air
# Airtime
How long a packet holds the channel. Slower [settings](/t/sf) and longer messages use more.
=> /t Glossary

@ /t/bw
# Bandwidth
How wide a signal is. **Narrower** hears weaker signals, but sends slower.
| kHz | Airtime |
|---|---|
| 62.5 | 2x |
| 125 | 1x |
| 250 | 0.5x |
=> /t Glossary

@ /t/ch
# Channel
A group chat with a **shared key**. Anyone with the key can read and post.
=> /t Glossary

@ /t/comp
# Companion
A radio paired with your **phone or computer**. It's how you send and read messages.
=> /t Glossary

@ /t/cr
# Coding rate
Extra bits for **error correction**. More survives noise, but takes longer.
| CR | Extra |
|---|---|
| 5 (4/5) | +25% |
| 6 (4/6) | +50% |
| 7 (4/7) | +75% |
| 8 (4/8) | +100% |
=> /t Glossary

@ /t/dbm
# dBm
Power on a log scale. **+3 dB doubles it**, +10 dB is ten times.
| dBm | Power |
|---|---|
| 0 | 1 mW |
| 10 | 10 mW |
| 20 | 100 mW |
| 22 | 160 mW |
| 30 | 1 W |
=> /t Glossary

@ /t/duty
# Duty cycle
The share of time a radio may transmit. Some regions cap it, at **1% or 10%**.
=> /t Glossary

@ /t/fld
# Flood
Every repeater that hears the packet **sends it on**, so it spreads across the whole mesh.
=> /t Glossary

@ /t/hop
# Hop
One repeater along the way. Through two repeaters is **two hops**; straight is [zero](/t/zero).
=> /t Glossary

@ /t/ism
# ISM band
Radio bands anyone may use **without a licence**, within power limits.
=> /t Glossary

@ /t/lora
# LoRa
Long range, low power radio. Slow, but it decodes signals **below the noise**.
=> /t Glossary

@ /t/path
# Path
The repeaters a direct message goes through, learned from the reply to a [flood](/t/fld).
=> /t Glossary

@ /t/pre
# Preset
A named set of **frequency, bandwidth, SF and CR**. Everyone must use the same one.
=> /t Glossary

@ /t/key
# Keys
Your radio's **public key** is its identity: others use it to encrypt DMs to you. Keep the private key to yourself.
=> /t Glossary

@ /t/rpt
# Repeater
A radio that **forwards packets** for others, usually high up and often on solar.
=> /t Glossary

@ /t/room
# Room server
Keeps posts for people who **log in**, like a tiny bulletin board. This one also serves pages.
=> /t Glossary

@ /t/rssi
# RSSI
Received signal strength, in dBm. Nearer 0 is stronger.
| RSSI | Means |
|---|---|
| -60 | Loud |
| -90 | Good |
| -110 | Weak |
| -120 | Near the floor |
[SNR](/t/snr) tells you more.
=> /t Glossary

@ /t/sf
# Spreading factor
Each step up **doubles the airtime** and hears about 2.5 dB weaker signals.
| SF | Airtime | Gain |
|---|---|---|
| 7 | 1x | - |
| 8 | 2x | +2.5 dB |
| 9 | 4x | +5 dB |
| 10 | 8x | +7.5 dB |
| 11 | 16x | +10 dB |
| 12 | 32x | +12.5 dB |
=> /t Glossary

@ /t/snr
# SNR
Signal to noise ratio, in dB. **Above 0 is comfortable**, and LoRa still decodes below it:
| SF | Lowest SNR |
|---|---|
| 7 | -7.5 dB |
| 9 | -12.5 dB |
| 12 | -20 dB |
=> /t Glossary

@ /t/txp
# TX power
How hard a radio transmits, in [dBm](/t/dbm). More drains the battery; **height helps more**.
=> /t Glossary

@ /t/zero
# Zero hop
Sent only to radios **in range**, not repeated. These pages travel zero hop.
=> /t Glossary

@ /e
# Emergency
**Call [911] first** if you can.
=> /e/now Right now
=> /e/msg Help message
=> /e/chk Check-ins
=> /e/pwr Power outage
=> /e/kit Go-kit
=> /e/info Local contacts
=> / Home

@ /e/now
# Right now
1. **Call [911]** if any phone works
2. If not, post a [help message](/e/msg) in [#emergency](/c/emg)
3. Stay where you are if it's safe
4. Keep the radio on and **answer questions**
=> /e Emergency

@ /e/msg
# Help message
Start with **HELP**, then:
1. **Where**: road, landmark, or grid
2. **Who**: how many, any hurt
3. **What** happened
4. **Need**: what would help
\`\`\`
HELP Oak Rd bridge. 2 people, 1 hurt leg. Car in ditch. Need tow, medic.
\`\`\`
=> /e Emergency

@ /e/chk
# Check-ins
**[Sunday 7pm]** on [#emergency](/c/emg): your name and OK, like \`Sam-Hill OK\`. It proves the mesh works.
=> /e Emergency

@ /e/pwr
# Power outage
* Solar repeaters **keep running**
* Dim your screen, turn off GPS
* Check in **once an hour**, not more
=> /e Emergency

@ /e/kit
# Go-kit
* Radio and **spare antenna**
* Charged **power bank** and cable
* Our [settings](/n/set) on paper
* This wiki's [contacts](/e/info), written down
* A small solar panel, if you have one
=> /e Emergency

@ /e/info
# Local contacts
| Who | How |
|---|---|
| Emergency | [911] |
| Non-emergency | [number] |
| Shelter | [place] |
=> /e Emergency

@ /v
# Events
=> /v/meet Meetup
=> /v/net Weekly net
=> /v/hunt Range day
=> /v/past Past events
=> / Home

@ /v/meet
# Meetup
| When | [First Saturday, 10am] |
| Where | [place] |
| Bring | Radio, cable, questions |
=> /v Events

@ /v/net
# Weekly net
**[Sunday 7pm]** on [#emergency](/c/emg). Check in with your name and where you are.
=> /e/chk Check-ins

@ /v/hunt
# Range day
**[Date]**: we spread out over [area] and log who hears whom, and the [SNR](/t/snr).
=> /n/map Coverage

@ /v/past
# Past events
| Date | What |
|---|---|
| [Date] | [what happened] |
| [Date] | [what happened] |
=> /v Events

@ /a
# About this wiki
=> /a/who Who runs it
=> /a/edit How to edit
=> /a/size How big a page is
=> /a/log Changes
=> / Home

@ /a/who
# Who runs it
Admins: **[names]**. Message one of them, or post in [#help](/c/help).
=> /a About

@ /a/edit
# How to edit
Admins log in to this room in **MeshCore Manager** and press **Edit**. Pages take a little markdown:
| Type | Get |
|---|---|
| \`**bold**\` | **bold** |
| \`*italic*\` | *italic* |
| \`[text](/page)\` | a link |
| \`1. item\` | a numbered list |
=> /a About

@ /a/size
# How big a page is
| What | Size |
|---|---|
| Per packet | ~140 bytes |
| Per page | 3 packets |
| Most per page | ~420 bytes |
| Pages per room | 128 |
| Packet airtime | [~0.5 s] |
This page is a long one: three packets, near full.
**Most fit in one**, so they load in one go.
Each packet waits for an ACK, so long pages take a few seconds.
=> /a About

@ /a/log
# Changes
| Date | What |
|---|---|
| [Date] | Started from the MeshCore Manager wiki |
=> /a About
`

export const WIKI: SiteTemplate = {
  name: 'Wiki',
  description: 'A wiki for your mesh: start here, rules, channels, network, guides, glossary and more',
  pages: parseSite(WIKI_TEXT),
}

export const SITE_TEMPLATES: SiteTemplate[] = [WIKI]
