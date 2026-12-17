# Tribal Lands

A browser-based reimagining of the classic Populous: shape the land, guide your people, conquer rival gods. It is a homage to the classic god games of the 16-bit era, however, with its own voxel-based worlds, people and art.

You are the god of the **Dawn tribe**. Your followers wander a floating island looking for flat
land to settle. Raise and lower the earth to give them room, and their tents grow into huts,
cottages, longhouses, keeps and castles. More people means more mana. Spend it on earthquakes,
swamps, volcanoes and floods, or raise a champion. The **Dusk tribe** and its god are doing the
same on the far side of the island. Wipe them out to claim the world and move on to the next.

## Play

New to god games? Pick **Tutorials**, then **Basic**, on the main menu. It plays the first world with you, step by
step: a gold arrow points at the button to press and a marker shows where on the island to use it,
starting with where your people are.

- **Desktop:** click to use the selected power (right click lowers or raises instead). Drag or use
  WASD / arrows to look around, Q / E to turn, R / V to tilt (or right-drag: sideways turns, up /
  down tilts), wheel or Z / X to zoom, and 0 or Home to reset the view, C to follow your walkers in turn. Keys 1-8 pick a power,
  F / G / H set Settle / Gather / Fight. T changes the game speed, Esc pauses, M toggles sound. Options (main menu or pause) has Sound, Graphics quality and, on touch screens, a left-handed layout.
- **Phone and tablet:** tap to use a power, long-press for the opposite. Drag or use the joystick
  to look around, pinch to zoom, twist with two fingers to turn, and slide two fingers up or down
  to tilt. Powers and behaviours are on the toolbar.
- **View buttons** (every device): hold to turn, tilt or zoom; the walker button follows your
  walkers in turn (champions first); the house button returns to the normal view.
- **Gamepad:** left stick looks around, right stick turns and tilts, triggers zoom, R3 resets the
  view, A / B cast, LB / RB pick a power, X / Y change behaviour, Start pauses.

Level whole patches at once with **Flatten** (swipe to sculpt), plant a **war banner** to choose
where your fighters gather, and check the **planning overlay** for flat land, your reach and each
tribe's territory. Build near **food** (mushrooms, berries, strawberries, herbs, and root crops like carrots,
potatoes and turnips) and your settlements grow faster. As your tribe grows it advances from the
Stone to the Bronze and Iron ages. Kind acts make you a benevolent god (faster growth, and small
enemy villages may join you); cruel miracles make you wrathful (fiercer walkers, cheaper wrath).
Win by conquest, or by completing a **Wonder**. Some islands have **standing stones**: hold
them for mana and reach, and on some worlds holding them all, or a great raid, wins too. The
**weather** matters (rain speeds growth, ash slows it, sand slows walkers, and heavy snow freezes
the shore so walkers can cross), and every rival god has a character of its own. From the second band of
worlds, **fog** hides the land your people haven't explored. The » button speeds the game up. A power's reach lights up before you cast it, the map
flashes where trouble starts (with a list of recent events under it: pick one to look there), coloured borders mark
each tribe's land, and you're warned when the rival gathers its warriors. When a world ends, a chart shows how both
tribes grew. Once you know the basics, the **Intermediate** tutorial has you found a Wonder and strike with the
miracles of wrath, and the **Advanced** one walks through the rest.

Grown settlements may take a calling: a **temple** (more mana), an **armoury** (stronger
walkers), a **house of healing** (faster growth), a **granary** (more people) or a
**watchtower** (a longer reach for your powers).

Choose your **difficulty** (Pilgrim, Chieftain or God-king), earn up to **three stars** a world
(win, win within par, win by Wonder or with few losses), face a **challenge** at the end of every
band of ten, and race everyone else on the **daily world**: the same island for all players each
day. Each win scores points (faster, with fewer losses, a Wonder and later ages score more, and
harder worlds count for more); good scores go on this device's **High scores** and, in an online
build, the **Hall of Fame** for every player. Stars add up to **boons** that help on every world
after: an extra follower, more mana, a cheaper Blessing, a longer reach. Lose a world twice and you'll be offered a gentler try.

Worlds cycle through four lands (green meadows, sun-baked dunes, frozen steppe and the ember
wastes with their lava seas), each with six kinds of tree, six plants, six food crops and six
shapes of stone. The land answers every miracle: clods fly when you dig, settlements crumble into
rubble, volcanoes spit lava and smoke, quakes raise dust and fields give off pollen. Days turn to moonlit nights, when torches
and windows light up the settlements, chimneys smoke and fireflies come out; paths wear into the grass where people walk,
the sea glints in the sun, storms bring lightning and thunder; rain, snow, ash or blowing sand come and go with
each land, trees sway in the wind and turn with the seasons, deer and hares graze, lava lights the ember
lands from below, settlements stand in scaffolding as they grow, and the sea pours off the
island's edge. Worlds come in bands
of ten, from Very Easy to Godlike, the islands growing larger as you go, and every world's rival is a little sharper than the last. Its fighters find their way round water, and its god will
raise causeways to reach you.

## Run it

```sh
npm install
npm run dev      # http://localhost:5221/tribal-lands/
npm run build    # production build in dist/
```

The game picks a graphics tier for your device, from high-end desktops down to phones seven or
eight years old. Add `?tier=high|mobile-high|mid|low|very-low` to the URL to force one.


## License

Released under the [MIT License](LICENSE). _Populous_ is a trademark of its owners; this is an independent, non-commercial homage. All worlds, names, characters, art, sound and music are original and generated in code.
