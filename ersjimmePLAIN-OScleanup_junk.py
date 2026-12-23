[33mcommit c3d1f356ab5d593a6aa33b34e5f93b483b412eff[m[33m ([m[1;33mtag: [m[1;33mv1.0.0[m[33m)[m
Author: jimme <jimme@local>
Date:   Wed Dec 23 14:56:29 2026 +0100

    import: full PLAIN-CONSOLE arena workspace

 .gitignore                                   |    6 [32m+[m
 README.md                                    |  202 [32m+[m[31m-[m
 brand/logo-app-icon.png                      |  Bin [31m0[m -> [32m346822[m bytes
 brand/logo-mark.png                          |  Bin [31m0[m -> [32m77842[m bytes
 brand/logo-source.png                        |  Bin [31m0[m -> [32m213214[m bytes
 brand/logo.ico                               |  Bin [31m0[m -> [32m128581[m bytes
 build/auto/clean                             |    4 [32m+[m
 build/auto/config                            |   22 [32m+[m
 build/config/hooks/9990-plain-os.chroot.sh   |  110 [32m+[m
 build/config/package-lists/plain.list.chroot |   71 [32m+[m
 catalog/example.manifest.json                |   24 [32m+[m
 catalog/games.json                           |   38 [32m+[m
 catalog/manifest.json                        |    6 [32m+[m
 catalog/version.json                         |    5 [32m+[m
 docs/CATALOGUE.md                            |  121 [32m+[m
 docs/COMPATIBILITE.md                        |   80 [32m+[m
 docs/GUIDE.md                                |  160 [32m++[m
 docs/WINDOWS.md                              |   79 [32m+[m
 integrations/ninogames/README.md             |   67 [32m+[m
 launcher/downloader.py                       |  258 [32m++[m
 launcher/exe_finder.py                       |   72 [32m+[m
 launcher/extractor.py                        |  168 [32m++[m
 launcher/installer.py                        |  136 [32m+[m
 launcher/library.py                          |  144 [32m+[m
 launcher/runner.py                           |  117 [32m+[m
 launcher/state.py                            |  122 [32m+[m
 launcher/ui.py                               |  614 [32m+++++[m
 main.js                                      |   66 [32m+[m
 package.json                                 |   50 [32m+[m
 plain-os/README.md                           |   88 [32m+[m
 plain-os/bin/make-catalog.mjs                |   37 [32m+[m
 plain-os/lib/catalog.js                      |  104 [32m+[m
 plain-os/lib/dev-watcher.js                  |   80 [32m+[m
 plain-os/lib/game-sources.js                 |  720 [32m+++++[m
 plain-os/lib/gamepad.js                      |  102 [32m+[m
 plain-os/lib/installer.js                    |  140 [32m+[m
 plain-os/lib/launcher.js                     |   75 [32m+[m
 plain-os/lib/multiplayermod.json             |  831 [32m++++++[m
 plain-os/lib/ninogames-library.js            |  162 [32m++[m
 plain-os/lib/ninogames-multiplayer.js        |  575 [32m++++[m
 plain-os/lib/ninogames-party.js              |  270 [32m++[m
 plain-os/lib/ninogames.js                    |   77 [32m+[m
 plain-os/lib/scraper.js                      |  122 [32m+[m
 plain-os/lib/store.js                        |  162 [32m++[m
 plain-os/lib/transfer.js                     |   36 [32m+[m
 plain-os/lib/updater.js                      |   92 [32m+[m
 plain-os/main.js                             |  295 [32m+++[m
 plain-os/package-lock.json                   | 3603 [32m++++++++++++++++++++++++++[m
 plain-os/package.json                        |   46 [32m+[m
 plain-os/preload.js                          |   53 [32m+[m
 plain-os/renderer/app.js                     |  318 [32m+++[m
 plain-os/renderer/assets/logo-mark.png       |  Bin [31m0[m -> [32m77842[m bytes
 plain-os/renderer/index.html                 |  317 [32m+++[m
 plain-os/renderer/multiplayer.css            |  438 [32m++++[m
 plain-os/renderer/renderer.js                |  721 [32m++++++[m
 plain-os/renderer/style.css                  |  188 [32m++[m
 plain-os/test/catalog.test.js                |  154 [32m++[m
 plain-os/test/dev-watcher.test.js            |   69 [32m+[m
 plain-os/test/game-sources.test.js           |  278 [32m++[m
 plain-os/test/gamepad.test.js                |   85 [32m+[m
 plain-os/test/helpers.js                     |   28 [32m+[m
 plain-os/test/launcher.test.js               |  102 [32m+[m
 plain-os/test/ninogames-library.test.js      |  106 [32m+[m
 plain-os/test/ninogames-multiplayer.test.js  |  192 [32m++[m
 plain-os/test/ninogames-party.test.js        |  161 [32m++[m
 plain-os/test/ninogames.test.js              |   56 [32m+[m
 plain-os/test/renderer-startup.test.js       |   90 [32m+[m
 plain-os/test/store.test.js                  |   89 [32m+[m
 plain-os/test/updater.test.js                |   86 [32m+[m
 preload.js                                   |    9 [32m+[m
 renderer/app.js                              |  187 [32m++[m
 renderer/bigpicture.html                     |  155 [32m++[m
 renderer/index.html                          |   31 [32m+[m
 renderer/onboarding.html                     |   53 [32m+[m
 renderer/renderer.js                         |  451 [32m++++[m
 renderer/style.css                           |  188 [32m++[m
 scrape.py                                    |  105 [32m+[m
 scraper/ankergames.py                        |   14 [32m+[m
 scraper/generic.py                           |  209 [32m++[m
 scraper/parse.py                             |  401 [32m+++[m
 scraper/steamrip.py                          |   10 [32m+[m
 scripts/build-iso.sh                         |   72 [32m+[m
 scripts/flash-usb.sh                         |   94 [32m+[m
 scripts/scraper.js                           |  246 [32m++[m
 scripts/test-vm.sh                           |   69 [32m+[m
 tests/smoke.test.js                          |   91 [32m+[m
 86 files changed, 16274 insertions(+), 1 deletion(-)
