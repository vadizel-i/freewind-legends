# Google Sheet для плейтеста (необязательно)

Игра шлёт `run_end` (POST, text/plain, no-cors) на `CONFIG.playtest.sheetUrl`; по умолчанию `null` — ничего не уходит. Без сети игра не ломается.

1. Новая Google Таблица → Расширения → Apps Script, вставить:
```js
function doPost(e) {
  const d = JSON.parse(e.postData.contents);
  const sh = SpreadsheetApp.getActiveSheet();
  if (sh.getLastRow() === 0) sh.appendRow(['time', 'player', 'session', 'mode', 'look', 'run', 'result', 'score', 'perfect', 'good', 'miss', 'seconds', 'luck']);
  sh.appendRow([new Date(d.t), d.player, d.session, d.mode, d.look, d.run, d.result, d.score, d.perfect, d.good, d.miss, d.seconds, d.luck]);
  return ContentService.createTextOutput('ok');
}
```
2. Развернуть → Новое развёртывание → Веб-приложение, доступ «Все» → скопировать URL `.../exec`.
3. Вписать URL в `src/config.js` → `playtest.sheetUrl`, выложить игру.
