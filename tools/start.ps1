# Аналитик — запуск на этом компьютере.
. (Join-Path $PSScriptRoot 'common.ps1')
try {
  Say 'Запускаю «Аналитика»...' 'Cyan'
  if (-not (Start-App)) { throw "Программа не запустилась. Подробности в файле data\errors.log" }
  if (-not (Start-OllamaIfNeeded)) { Say 'ИИ не установлен. Программа работает и без него, ИИ помогает только с необычными вопросами; для ИИ запустите «1_Установка_ИИ.bat».' 'Yellow'; Start-Sleep -Seconds 4 }
  Start-Process "http://localhost:$($script:Port)/"
} catch { Say "Ошибка: $($_.Exception.Message)" 'Red'; exit 1 }