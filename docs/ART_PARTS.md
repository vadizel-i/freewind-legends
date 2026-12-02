# Части для рига (арт готов, 02.12)

Все в `assets/`, вырезаны `tools/cutout.py`, уменьшены ×0.5. Сырые картинки — `art_in/`.
Масштаб между частями НЕ согласован (каждая генерилась отдельно): scale каждой части подбирать в ?lab «Риг»
по цельному референсу персонажа (aren.png, mira.png, naia.png, haldor.png, brute2.png, spirit.png, guardian.png).
Pivot/attach замерять по факту, в config.rig.

| Юнит | torso | руки | ноги / прочее | Референс |
|---|---|---|---|---|
| Haldor | haldor_body2 | haldor_armb2 (задняя, поверх торса; старая haldor_arm не используется), haldor_armf (со щитом, локоть 90°), haldor_armf_straight (выпад, подмена на пике удара) | haldor_lega, haldor_legb, haldor_cape, shield | haldor.png |
| Aren | aren_torso | aren_armf2 (пустой хват), aren_armb2 — без наплечников, под торсом (старые aren_armf/armb не используются) | aren_leg (одна — вторая той же текстурой, темнее) | aren.png |
| Mira | mira_torso | mira_armf2, mira_armb2 — без наплечников | mira_legf, mira_legb | mira.png |
| Naia | naia_torso (мантия до подола) | naia_armf2, naia_armb2 — без наплечников | naia_foot (×2), naia_staff2 (посох без руки) | naia.png |
| Кабан | brute_torso (с задней рукой) | brute_club (рука с дубиной, pivot в плече справа) | brute_legf, brute_legb | brute2.png (новый цельный, заменяет brute.png) |
| Дух | spirit_body | — | spirit_wing (двойное крыло, ×2 зеркалом) | spirit.png |
| Страж | guardian_torso (с ядром) | guardian_arml, guardian_armr | guardian_leg (×2 зеркалом) | guardian.png |
| Лидер, шмотки | — | — | cape_cloak (дорожный плащ, слой за телом), cape_mantle (мантия), necklace_worn (на грудь) | — |

Оружие лидера: staff_wood / staff_wind в кулак armf (вместо aren_body + aren_hand). Mira — те же точки крепления шмоток.

Руки *_arm?2 (02.12): исходники в `art_in/` уже с прозрачным фоном (RGBA), поэтому не через `tools/cutout.py` (он переводит в RGB и даёт цветную кайму по краю), а обрезка по их альфе с отступом 8 px и ×0.5.
