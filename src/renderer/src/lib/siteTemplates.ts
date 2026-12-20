/**
 * Whole sites a room admin can put on a room in one go, as opposed to the one-page templates in pageTemplates.ts.
 *
 * The wiki is written for pages sent over LoRa: short paths (a path takes room in every packet), almost every page in
 * one packet so it loads in one round trip, no %theme line (it would cost ~35 bytes on every page), and one link up to
 * its section at the end. Square brackets mark what an admin should fill in for their own mesh.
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
Everything about our LoRa mesh, in pages small enough to send by radio.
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
New to the mesh? Read these in order.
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
Open firmware for small LoRa radios. Messages hop from radio to radio. No internet, no cell towers.
=> /s Start here

@ /s/need
# What you need
A LoRa radio with MeshCore companion firmware, and the MeshCore app on your phone.
=> /s Start here

@ /s/set
# Match our settings
Every radio here must use the same frequency, bandwidth, SF and CR, or it hears nothing.
=> /n/set Our settings

@ /s/name
# Pick a name
Your name goes out in every advert. Keep it short, like Sam-Hill. Skip your full name.
=> /s Start here

@ /s/hi
# Say hi
Post in Public, or log in to this room and leave a note in Chat. Someone will answer.
=> /s Start here

@ /s/dm
# Send a direct message
The first one floods the mesh. Once a reply comes back, later ones take a direct path.
=> /s Start here

@ /s/ch
# Join a channel
Add a hashtag channel by its exact name, like #town. Case matters.
=> /c Channels

@ /s/sec
# Privacy basics
DMs are encrypted end to end. Channels are readable by anyone with the name or key.
=> /q/who More

@ /r
# House rules
Short version: share the air and be decent.
=> /r/air Share the airtime
=> /r/kind Be kind
=> /r/spam No spam
=> /r/bots Bots
=> /r/emg Emergencies first
=> /r/law Radio law
=> / Home

@ /r/air
# Share the airtime
One radio talking blocks everyone near it. Keep messages short and flood adverts rare.
=> /r House rules

@ /r/kind
# Be kind
Everyone here is a neighbour. No harassment, slurs or doxxing.
=> /r House rules

@ /r/spam
# No spam
No ads, chains or reposts. Send once: the mesh retries for you.
=> /r House rules

@ /r/bots
# Bots
Welcome if they answer only when asked. Ask an admin before you run one.
=> /r House rules

@ /r/emg
# Emergencies first
When someone posts an emergency, stop chatting until it's handled.
=> /e Emergency

@ /r/law
# Radio law
We use licence-free ISM bands. Stay within your region's power and duty cycle limits.
=> /r House rules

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
Every radio has it from the start, and anyone can read it. Fine for hellos, not secrets.
=> /c Channels

@ /c/hash
# Hashtag channels
The key comes from the name, so anyone who types the same name can read and post.
=> /c Channels

@ /c/priv
# Private channels
A random secret key. Share it in person or by DM. Only people with the key can read it.
=> /c Channels

@ /c/new
# Start a channel
Pick a short hashtag name, post it in Public, and ask an admin to list it here.
=> /c Channels

@ /c/town
# #town
Local news, events, lost and found. [What else people use it for.]
=> /c Channels

@ /c/wx
# #weather
Conditions and warnings. Keep it short: place, what, when.
=> /c Channels

@ /c/help
# #help
New to MeshCore? Ask anything here. No question is too basic.
=> /c Channels

@ /c/swap
# #swap
Buy, sell and trade gear. Meet in person, and never send money to strangers.
=> /c Channels

@ /c/emg
# #emergency
Real emergencies and the weekly check-in only.
=> /e Emergency

@ /c/test
# #test
Pings and radio checks go here, not in Public. One ping is enough.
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
Frequency: [910.525] MHz
Bandwidth: [62.5] kHz
Spreading factor: [7]
Coding rate: [5]
=> /n Our network

@ /n/map
# Coverage
[Where the mesh reaches, and its dead spots.]
=> /g/rng Range test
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
Owner: [name]
Height: [m]
Antenna: [type]
Power: [solar/mains]
=> /n/rpt Repeaters

@ /n/r2
# [Water tower]
Owner: [name]
Height: [m]
Antenna: [type]
Power: [solar/mains]
=> /n/rpt Repeaters

@ /n/r3
# [Downtown]
Owner: [name]
Height: [m]
Antenna: [type]
Power: [solar/mains]
=> /n/rpt Repeaters

@ /n/r4
# [North ridge]
Owner: [name]
Height: [m]
Antenna: [type]
Power: [solar/mains]
=> /n/rpt Repeaters

@ /n/r5
# [Library]
Owner: [name]
Height: [m]
Antenna: [type]
Power: [solar/mains]
=> /n/rpt Repeaters

@ /n/r6
# [Fire station]
Owner: [name]
Height: [m]
Antenna: [type]
Power: [solar/mains]
=> /n/rpt Repeaters

@ /n/room
# Room servers
[This room]: [what it's for]
[Other room]: [what it's for]
Guest password: [hello]
=> /n Our network

@ /n/add
# Add your repeater
Tell an admin its name, place, antenna and power. Change its passwords first.
=> /g/pwd Passwords

@ /n/stat
# Status
[Date]: all repeaters up.
Report outages in #help.
=> /n Our network

@ /n/ids
# Naming
Repeaters: [town]-[place], like [AB]-Hill. People: anything short.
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
In the MeshCore app, tap Connect and pick your radio. The PIN is on its screen, or [123456].
=> /g Guides

@ /g/adv
# Send an advert
Zero hop reaches radios in range. Flood crosses the whole mesh, so use it sparingly.
=> /g Guides

@ /g/path
# Reset a path
DMs to someone stopped arriving? Reset the path. The next message floods and finds a route.
=> /g Guides

@ /g/ack
# Delivery ticks
A tick means their radio sent an ACK. No tick: it may have arrived and the ACK got lost.
=> /g Guides

@ /g/loc
# Share location
Adverts can carry a position, set by hand or GPS. Anyone who hears one sees it.
=> /g Guides

@ /g/rpt
# Set up a repeater
Flash repeater firmware, set our settings, name it, change both passwords, mount it high.
=> /g/spot Spots

@ /g/spot
# Repeater spots
Height beats power. Pick a clear view of the horizon, away from metal, with sun or power.
=> /g Guides

@ /g/room
# Set up a room
Flash room server firmware, set our settings, change both passwords, share its name.
=> /g Guides

@ /g/pwd
# Change passwords
Repeaters and rooms ship with known passwords. Change both before going live.
=> /g Guides

@ /g/fw
# Update firmware
Note your settings, then use the MeshCore web flasher. Do repeaters while you can reach them.
=> /g Guides

@ /g/bat
# Save battery
Turn off GPS you don't need, dim the screen, and lower TX power if you're heard well.
=> /g Guides

@ /g/rng
# Range test
One radio stays put, one moves and pings. Note where replies stop, and the SNR there.
=> /g Guides

@ /g/air
# Use less airtime
Short messages, few flood adverts, DMs once a path is known. Don't resend while it retries.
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
Screen and GPS for hiking, low power for solar repeaters, Bluetooth for your phone.
=> /h Hardware

@ /h/ant
# Antennas
A tuned antenna for our band is the cheapest range upgrade. Never transmit without one.
=> /h Hardware

@ /h/apos
# Antenna placement
Vertical, high, clear of metal. A window helps, a roof more. Each wall costs range.
=> /h Hardware

@ /h/coax
# Cables
Thin coax loses a lot at 900 MHz. Keep runs short or use low-loss cable. Seal joints.
=> /h Hardware

@ /h/batt
# Batteries
Use protected cells and keep them cool. Retire any cell that swells.
=> /h Hardware

@ /h/sun
# Solar
Size the panel for winter, with a battery that lasts several cloudy days.
=> /h Hardware

@ /h/box
# Enclosures
A sealed box, cable entry pointing down, and a vent plug so it doesn't collect water.
=> /h Hardware

@ /h/mast
# Masts
Brace for the worst wind you've seen. Ask before using a roof, and stay clear of power lines.
=> /h Hardware

@ /h/gnd
# Lightning
Ground the mast, put a surge arrestor on the coax, and don't climb when a storm is near.
=> /h Hardware

@ /h/car
# In the car
A roof antenna beats one inside. Power it from USB, and don't type while driving.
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
Check your settings match ours and the antenna is on. Then send a flood advert.
=> /n/set Settings

@ /f/tick
# No delivery ticks
The ACK didn't get back. Reset the path and try again. They may be out of range.
=> /f Troubleshooting

@ /f/rpt
# Can't reach a repeater
Check your settings, send a flood advert, then log in again. It may be down.
=> /n/stat Status

@ /f/ble
# Phone won't connect
Forget the radio in Bluetooth, restart the app, pair again. One phone at a time.
=> /f Troubleshooting

@ /f/batt
# Battery drains fast
GPS and a bright screen use the most. An old cell may have lost capacity.
=> /f Troubleshooting

@ /f/rng
# Poor range
Raise the antenna, use a tuned one, get away from metal. Indoors, try a window.
=> /h/apos Placement

@ /f/login
# Can't log in
Check the password with an admin. A login needs a path both ways.
=> /f Troubleshooting

@ /f/time
# Wrong times
Your radio's clock stamps your messages. The app sets it when you connect, or GPS does.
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
The firmware is open source and the airtime costs nothing. You pay for the radio.
=> /q FAQ

@ /q/lic
# Do I need a licence?
Not on the ISM band within your region's power limits. Check local rules if unsure.
=> /q FAQ

@ /q/net
# Does it need internet?
No. Radios talk to each other directly.
=> /q FAQ

@ /q/who
# Who can read my messages?
DMs: you and them. Public and hashtag: anyone with the name. Private: whoever has the key.
=> /q FAQ

@ /q/far
# How far does it reach?
A few km in town, tens of km hill to hill. Repeaters stretch it further.
=> /q FAQ

@ /q/hops
# How many hops?
Messages can cross many repeaters, but each hop adds delay and airtime.
=> /q FAQ

@ /q/mt
# Does it talk to Meshtastic?
No. Both use LoRa, but the protocols differ.
=> /q FAQ

@ /q/gps
# Do I need GPS?
No. It only sets your position and clock, and the app can do both.
=> /q FAQ

@ /q/cost
# What does it cost?
A radio is [$25-60]. A repeater adds an antenna, a box and maybe solar.
=> /q FAQ

@ /q/page
# What are these pages?
They live on a room server, which sends them over LoRa in up to 3 packets.
=> /a/size Why so short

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
A short reply saying a message arrived. DMs get them, channel messages don't.
=> /t Glossary

@ /t/adv
# Advert
A packet with a radio's name, key and maybe position. How radios find each other.
=> /t Glossary

@ /t/air
# Airtime
How long a packet holds the channel. Slower settings and longer messages use more.
=> /t Glossary

@ /t/bw
# Bandwidth
How wide a signal is. Narrower hears weaker signals but sends slower.
=> /t Glossary

@ /t/ch
# Channel
A group chat with a shared key. Anyone with the key can read and post.
=> /t Glossary

@ /t/comp
# Companion
A radio paired with your phone or computer. It's how you send and read messages.
=> /t Glossary

@ /t/cr
# Coding rate
Error correction in each packet. Higher survives noise better but takes longer.
=> /t Glossary

@ /t/dbm
# dBm
Power on a log scale: 0 dBm is 1 mW, 20 dBm is 100 mW, 30 dBm is 1 W.
=> /t Glossary

@ /t/duty
# Duty cycle
The share of time a radio may transmit. Some regions cap it, at 1% or 10%.
=> /t Glossary

@ /t/fld
# Flood
Every repeater that hears the packet sends it on, so it spreads across the mesh.
=> /t Glossary

@ /t/hop
# Hop
One repeater along the way. Through two repeaters is two hops; straight is zero.
=> /t Glossary

@ /t/ism
# ISM band
Radio bands anyone may use without a licence, within power limits.
=> /t Glossary

@ /t/lora
# LoRa
Long range, low power radio. Slow, but it decodes signals below the noise.
=> /t Glossary

@ /t/path
# Path
The repeaters a direct message goes through, learned from the reply to a flood.
=> /t Glossary

@ /t/pre
# Preset
A named set of frequency, bandwidth, SF and CR. Everyone must use the same one.
=> /t Glossary

@ /t/key
# Public key
Your radio's identity. Others use it to encrypt DMs to you.
=> /t Glossary

@ /t/rpt
# Repeater
A radio that forwards packets for others, usually high up and often on solar.
=> /t Glossary

@ /t/room
# Room server
Keeps posts for people who log in, like a tiny bulletin board. This one serves pages.
=> /t Glossary

@ /t/rssi
# RSSI
Received signal strength in dBm. Nearer 0 is stronger: -60 is loud, -120 faint.
=> /t Glossary

@ /t/sf
# Spreading factor
Each step up reaches further and doubles the airtime.
=> /t Glossary

@ /t/snr
# SNR
Signal to noise ratio in dB. Above zero is comfortable; LoRa decodes a bit below.
=> /t Glossary

@ /t/txp
# TX power
How hard a radio transmits, in dBm. More drains the battery; height helps more.
=> /t Glossary

@ /t/zero
# Zero hop
Sent only to radios in range, not repeated. These pages travel zero hop.
=> /t Glossary

@ /e
# Emergency
Call [911] first if you can.
=> /e/now Right now
=> /e/msg Help message
=> /e/chk Check-ins
=> /e/pwr Power outage
=> /e/kit Go-kit
=> /e/info Local contacts
=> / Home

@ /e/now
# Right now
Call [911] if a phone works. If not, post in #emergency where you are and what you need.
=> /e/msg Format

@ /e/msg
# Help message
HELP, where, how many, what's wrong, what you need. HELP Oak Rd bridge, 2 people, car stuck.
=> /e Emergency

@ /e/chk
# Check-ins
[Sunday 7pm] on #emergency: send your name and OK. It proves the mesh works.
=> /e Emergency

@ /e/pwr
# Power outage
Solar repeaters keep running. Dim your screen and check in once an hour.
=> /e Emergency

@ /e/kit
# Go-kit
Radio, charged power bank, cable, spare antenna, and our settings on paper.
=> /e Emergency

@ /e/info
# Local contacts
Emergency: [911]
Non-emergency: [number]
Shelter: [place]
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
[First Saturday, 10am, place]. Bring your radio for help with setup and antennas.
=> /v Events

@ /v/net
# Weekly net
[Sunday 7pm] on #emergency. Check in with your name and where you are.
=> /e/chk Check-ins

@ /v/hunt
# Range day
[Date]: we spread out over [area] and log who hears whom.
=> /n/map Coverage

@ /v/past
# Past events
[Date]: [what happened]
[Date]: [what happened]
=> /v Events

@ /a
# About this wiki
=> /a/who Who runs it
=> /a/edit How to edit
=> /a/size Why pages are short
=> /a/log Changes
=> / Home

@ /a/who
# Who runs it
Admins: [names]. Message one of them, or post in #help.
=> /a About

@ /a/edit
# How to edit
Admins log in to this room in MeshCore Manager and press Edit.
=> /a About

@ /a/size
# Why pages are short
A page is at most 3 packets of about 140 bytes. Most here fit in one, so they load fast.
=> /a About

@ /a/log
# Changes
[Date]: started from the MeshCore Manager wiki.
=> /a About
`

export const WIKI: SiteTemplate = {
  name: 'Wiki',
  description: 'A wiki for your mesh: start here, rules, channels, network, guides, glossary and more',
  pages: parseSite(WIKI_TEXT),
}

export const SITE_TEMPLATES: SiteTemplate[] = [WIKI]
