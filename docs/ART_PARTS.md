# Части для рига (арт готов, 02.12)

Все в `assets/`, вырезаны `tools/cutout.py`, уменьшены ×0.5. Сырые картинки — `art_in/`.
Масштаб между частями НЕ согласован (каждая генерилась отдельно): scale каждой части подбирать в ?lab «Риг»
по цельному референсу персонажа (aren.png, mira.png, naia.png, haldor.png, brute2.png, spirit.png, guardian.png).
Pivot/attach замерять по факту, в config.rig.

| Юнит | torso | руки | ноги / прочее | Референс |
|---|---|---|---|---|
| Haldor | haldor_body2 | haldor_armb2 (задняя, поверх торса; старая haldor_arm не используется), haldor_armf (со щитом, локоть 90°), haldor_armf_straight (выпад, подмена на пике удара) | haldor_lega, haldor_legb, haldor_cape, shield | haldor.png |
| Aren | aren3_torso (03.12, из aren_noarms) | aren3_armf (кулак с дыркой, слева на экране), aren3_armb (открытая, справа) — под торсом | aren3_legl, aren3_legr | aren_pose.png (см. tools/cut_hero.py) |
| Mira | mira3_torso | mira3_armf, mira3_armb — под торсом; mira3_braid (коса под рукой) | mira3_legl, mira3_legr | mira_pose.png |
| Naia | naia3_torso (мантия до подола) | naia3_armf, naia3_armb — под торсом; naia3_braid (волосы под рукой) | naia3_legl, naia3_legr (сапоги), naia_staff2 (посох без руки) | naia_pose.png |
| Кабан (03.12) | brute3_torso | brute3_club (рука с дубиной, armFront), brute3_armb (кулак) — под торсом | brute3_legl, brute3_legr | brute_pose.png (`tools/cut_hero.py brute`; цельный brute2 — при rig null) |
| Дух | spirit_body | — | spirit_wing (двойное крыло, ×2 зеркалом) | spirit.png |
| Страж (03.12) | guardian3_torso (noarms до низа юбки, с ядром и наплечниками) | guardian3_arml (armFront), guardian3_armr (armBack) — под торсом | guardian3_legl, guardian3_legr | guardian_pose.png (`tools/cut_hero.py guardian`; цельный guardian.png — при rig null) |
| Лидер, шмотки | — | — | cape_cloak (дорожный плащ, слой за телом), cape_mantle (мантия), necklace_worn (на грудь) | — |

Оружие лидера: staff_wood / staff_wind в кулак armf (вместо aren_body + aren_hand). Mira — те же точки крепления шмоток.

Руки *_arm?2 (02.12): исходники в `art_in/` уже с прозрачным фоном (RGBA), поэтому не через `tools/cutout.py` (он переводит в RGB и даёт цветную кайму по краю), а обрезка по их альфе с отступом 8 px и ×0.5.

03.12: Aren, Mira, Naia — новый арт `art_in/<имя>_pose.png` (A-поза) + `<имя>_noarms.png`. Нарезка воспроизводима: `python tools/cut_hero.py aren|mira|naia [--debug DIR]` (параметры героев — словарь HEROES в начале скрипта; `--debug` кладёт сборку в покое и карту разности с pose). Все части одного масштаба, scale = 1.
