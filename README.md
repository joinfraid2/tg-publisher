# TG Market Assistant

Поиск и публикация объявлений в группах Telegram. Для Нячанга есть подборка групп, фильтры по районам и распознавание цен в донгах.

[Открыть приложение](https://tg-market-assistant.joinfraid2.workers.dev/) · [Исходный код и инструкция](https://github.com/joinfraid2/tg-publisher/tree/tg-market-assistant/WebPublisher) · [Лицензия MIT](https://github.com/joinfraid2/tg-publisher/blob/tg-market-assistant/WebPublisher/LICENSE) · [Сообщить об ошибке](https://github.com/joinfraid2/tg-publisher/issues)

**Finder** собирает объявления из выбранных групп, объединяет повторы и показывает историю цен. Можно сохранить фильтр, добавить товар в избранное или сравнить несколько предложений.

**Publisher** помогает подготовить объявление, выбрать группы и проверить отправку. Публикация идёт от вашего личного аккаунта. Соблюдайте правила групп и ограничения Telegram.

## Запуск на своём компьютере

Проверено с Node.js 24. Для локального сервера в примере используется Python 3. Во время сборки потребуется интернет для загрузки весов MobileNet.

```sh
git clone --branch tg-market-assistant --single-branch https://github.com/joinfraid2/tg-publisher.git
cd tg-publisher/WebPublisher
npm ci --ignore-scripts
npm test
npm run build
python -m http.server 8080 --bind 127.0.0.1 --directory dist
```

Откройте [localhost:8080](http://localhost:8080) в отдельной вкладке. Для размещения на своём сервере используйте содержимое `dist/` и отдельный HTTPS-адрес.

## Участие в проекте

Для изменений веб-приложения создавайте pull request в ветку `tg-market-assistant`. Проверьте тесты и сборку. Для исправлений распознавания цен или категорий добавьте тест с вымышленным примером.

В описании ошибки укажите браузер, шаги, ожидаемый и фактический результат. Не прикладывайте данные входа, сессии, личные сообщения, ссылки на закрытые группы или необработанные журналы.

## Лицензия

Авторский код TG Market Assistant в каталоге `WebPublisher/` ветки `tg-market-assistant` распространяется под [MIT](https://github.com/joinfraid2/tg-publisher/blob/tg-market-assistant/WebPublisher/LICENSE). Лицензия не распространяется на другие приложения репозитория. Сторонние библиотеки, веса модели и шрифты сохраняют свои лицензии. См. [Inter](https://github.com/joinfraid2/tg-publisher/blob/tg-market-assistant/WebPublisher/fonts/inter-LICENSE.txt) и [Oswald](https://github.com/joinfraid2/tg-publisher/blob/tg-market-assistant/WebPublisher/fonts/oswald-LICENSE.txt).
