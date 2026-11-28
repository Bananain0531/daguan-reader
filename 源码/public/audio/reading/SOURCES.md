# Reading ambience recordings

Ten CC0 field recordings, edited into 180-second stereo loops. Verified 2026-11-17.

License: https://creativecommons.org/publicdomain/zero/1.0/

- rain.ogg — 雨声 / gentle steady spring rain city (#852917)
  Author: Garuda1982
  Source: https://freesound.org/people/Garuda1982/sounds/852917/
  Download: https://cdn.freesound.org/previews/852/852917_2061858-hq.mp3
  Source format: Public high-quality MP3 preview

- ocean.ogg — 海风与潮汐 / Petites vagues et plage #2 (#1448)
  Author: Joseph SARDIN
  Source: https://lasonotheque.org/petites-vagues-et-plage-2-s1448.html
  Download: https://lasonotheque.org/UPLOAD/ogg/1448.ogg

- summer.ogg — 夏日虫鸣 / Campagne la nuit #4 (#1880)
  Author: Joseph SARDIN
  Source: https://lasonotheque.org/campagne-la-nuit-4-s1880.html
  Download: https://lasonotheque.org/UPLOAD/ogg/1880.ogg

- fire.ogg — 夜晚篝火 / Campfire 02 (#729396)
  Author: HECKFRICKER
  Source: https://freesound.org/people/HECKFRICKER/sounds/729396/
  Download: https://cdn.freesound.org/previews/729/729396_12863902-hq.mp3
  Source format: Public high-quality MP3 preview

- birds.ogg — 林间鸟鸣 / Forest #4 (#2749)
  Author: Joseph SARDIN
  Source: https://bigsoundbank.com/forest-4-s2749.html
  Download: https://lasonotheque.org/UPLOAD/ogg/2749.ogg

- stream.ogg — 山涧溪流 / Ruisseau de montagne #1 (#2754)
  Author: Pierre SIBANARCO
  Source: https://lasonotheque.org/ruisseau-de-montagne-1-s2754.html
  Download: https://lasonotheque.org/UPLOAD/ogg/2754.ogg

- wind.ogg — 林间风声 / Wind in the Trees (#0904)
  Author: Joseph SARDIN
  Source: https://bigsoundbank.com/forest-wind-in-the-trees-s0904.html
  Download: https://lasonotheque.org/UPLOAD/ogg/0904.ogg

- dawn.ogg — 乡野清晨 / Réveil des oiseaux #4 (#1906)
  Author: Joseph SARDIN
  Source: https://lasonotheque.org/reveil-des-oiseaux-4-s1906.html
  Download: https://lasonotheque.org/UPLOAD/ogg/1906.ogg

- tent.ogg — 帐篷雨与轻雷 / Pluie et Tonnerre sous tente (#0820)
  Author: Joseph SARDIN
  Source: https://lasonotheque.org/pluie-et-orage-sous-tente-s0820.html
  Download: https://lasonotheque.org/UPLOAD/ogg/0820.ogg

- meadow.ogg — 花田风声 / Champs de colza (#1350)
  Author: Joseph SARDIN
  Source: https://lasonotheque.org/champs-de-colza-s1350.html
  Download: https://lasonotheque.org/UPLOAD/ogg/1350.ogg

Edits: continuous three-minute excerpts from longer recordings (not three repeats of the former minute), 40 Hz high-pass, level adjustment, DC removal, and a four-second equal-power overlap. Head/tail energy is matched and the stereo wrap is placed at a quieter crossing. Fire transients are softened with extra encoding headroom. Play and pause use a separate 0.8-second fade; no silence is inserted at the loop seam. Stereo Ogg Opus assets are bundled for offline playback.

Scene notes: the tent recording includes light thunder; dawn includes several bird species. Rain was recorded in a city at night. Names describe the reading atmosphere and do not assert recording season. The original campfire was recorded near a fire in a wheel rim. These are licensed recorded sounds, not AI-generated audio.

Reproduction: scripts/prepare-reading-ambience.py accepts the numbered Ogg originals and the two public high-quality MP3 previews (852917 and 729396), plus a local FFmpeg executable. Preparation is not run at startup or during the app build. Sources/credits are retained even where optional under CC0.
