/* My KinoPub Library 0.1.0 — read-only Lampa extension, ES5 for TV browsers.
 * Existing KinoPub playback extension must remain installed and authorized.
 * Account token stays on the TV; used only in an HTTPS Authorization header
 * to api.service-kp.com. No proxy, analytics, logs, token refresh or writes.
 * API: https://kinoapi.com/api_bookmarks.html, api_watching.html, api_history.html
 */
(function () {
    'use strict';
    if (window.myKinopubLibraryStarted) return;
    window.myKinopubLibraryStarted = true;
    var API = 'https://api.service-kp.com/v1';
    var PAGE_SIZE = 20;
    var revision = 0;
    var request = null;
    var initialized = false;
    var rootTitle = 'Мой KinoPub';

    function clean(s) {
        return String(s == null ? '' : s).replace(/[<>]/g, '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 300);
    }
    function escape(s) {
        return clean(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function list(v) { return Array.isArray(v) ? v : []; }
    function id(v) { return /^\d+$/.test(String(v)) ? String(v) : ''; }
    function token() {
        var value = Lampa.Storage.get('kp_token', '');
        return typeof value === 'string' ? value : '';
    }
    function abort() {
        revision++;
        if (request) { var old = request; request = null; try { old.clear(); } catch (e) {} }
    }
    function later(fn) { setTimeout(fn, 0); }
    function closeToMenu() {
        abort();
        Lampa.Controller.toggle('menu');
    }
    function choice(title, items, onBack, onSelect) {
        var current = ++revision;
        Lampa.Select.show({
            title: escape(title), items: items,
            onBack: function () {
                if (current !== revision) return;
                abort();
                later(onBack);
            },
            onSelect: function (item) {
                if (current !== revision) return;
                abort();
                later(function () { onSelect(item); });
            }
        });
        return current;
    }
    function report(title, message, back, retry) {
        var items = [{ title: escape(message), value: 'back' }];
        if (retry) items.unshift({ title: 'Повторить запрос', value: 'retry' });
        choice(title, items, back, function (item) {
            if (item.value === 'retry') retry(); else back();
        });
    }
    function load(title, path, back, done) {
        var t = token();
        if (!t) { report(title, 'Сначала авторизуй KinoPub через существующий плагин.', back); return; }
        var retry = function () { load(title, path, back, done); };
        var serial = choice(title, [{ title: 'Загрузка…', subtitle: 'ОК или Назад — отмена' }], back, back);
        function complete(error, data) {
            if (serial !== revision) return;
            request = null;
            revision++;
            Lampa.Select.close();
            later(function () {
                if (token() !== t) { report(title, 'Аккаунт изменился. Открой раздел снова.', back); return; }
                if (error) report(title, error, back, retry);
                else done(data);
            });
        }
        try {
            request = new Lampa.Reguest();
            request.timeout(15000);
            request.silent(API + path, function (data) {
                if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = null; } }
                if (!data || typeof data !== 'object' || (data.status && Number(data.status) !== 200)) {
                    complete('Не удалось прочитать ответ KinoPub.'); return;
                }
                complete('', data);
            }, function (xhr) {
                var status = Number(xhr && xhr.status) || 0;
                complete(status === 401 || status === 403
                    ? 'Открой существующий KinoPub для обновления авторизации.'
                    : status ? 'Ошибка KinoPub: ' + status : 'Нет доступа к API. Возможна несовместимость сети или CORS на ТВ.');
            }, false, { headers: { Authorization: 'Bearer ' + t } });
        } catch (e) { complete('Не удалось запустить запрос на этом телевизоре.'); }
    }
    function main() {
        abort();
        choice(rootTitle, [
            { title: 'Продолжить просмотр', subtitle: 'Недосмотренные фильмы', value: 'movies' },
            { title: 'Я смотрю', subtitle: 'Сериалы с непросмотренными эпизодами', value: 'serials' },
            { title: 'Мои папки и закладки', value: 'folders' },
            { title: 'История просмотров', value: 'history' },
            { title: 'Отслеживаемые сериалы', subtitle: 'Сериалы из списка «Буду смотреть» с новыми эпизодами', value: 'watchlist' }
        ], closeToMenu, function (a) {
            if (a.value === 'folders') folders();
            else if (a.value === 'history') history(1);
            else if (a.value === 'movies') libraryList('Продолжить просмотр', '/watching/movies', main);
            else if (a.value === 'serials') libraryList('Я смотрю', '/watching/serials?subscribed=0', main);
            else if (a.value === 'watchlist') libraryList('Отслеживаемые сериалы', '/watching/serials?subscribed=1', main);
            else main();
        });
    }
    function folders() {
        load('Мои папки', '/bookmarks', main, function (data) {
            if (!Array.isArray(data.items)) { report('Мои папки', 'Неожиданный формат папок.', main); return; }
            var rows = list(data.items).filter(function (f) { return !!(f && id(f.id)); });
            if (!rows.length) { report('Мои папки', 'Пока нет папок в аккаунте.', main); return; }
            var items = rows.map(function (f) {
                return {title: escape(f.title || 'Папка'), subtitle: f.count == null ? '' : escape('Объектов: ' + f.count), folder: f};
            });
            choice('Мои папки', items, main, function (a) {
                libraryList(clean(a.folder.title || 'Папка'), '/bookmarks/' + id(a.folder.id), folders);
            });
        });
    }
    function clock(seconds) {
        var n = Math.max(0, Math.floor(Number(seconds) || 0));
        var h = Math.floor(n / 3600), m = Math.floor(n % 3600 / 60), s = n % 60;
        return (h ? h + ':' : '') + (h && m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
    }
    function itemTitle(item) { return clean(item.title || item.name || 'Без названия'); }
    function entry(value, isHistory) {
        var item = isHistory && value ? value.item : value;
        if (!item || !id(item.id)) return null;
        var title = itemTitle(item), details = [];
        if (item.year) details.push(clean(item.year));
        if (isHistory && value.media && value.media.title) details.push(clean(value.media.title));
        if (isHistory && value.time > 0) details.push('Позиция: ' + clock(value.time));
        return { title: escape(title), subtitle: escape(details.join(' · ')), contentItem: item };
    }
    function showPage(title, rows, page, back, extraNext) {
        var start = page * PAGE_SIZE;
        var pageRows = rows.slice(start, start + PAGE_SIZE);
        if (!pageRows.length) { report(title, 'В этом разделе пока пусто.', back); return; }
        if (page > 0) pageRows.unshift({title: '← Предыдущая страница', nav: -1});
        if (start + PAGE_SIZE < rows.length) pageRows.push({title: 'Следующая страница →', nav: 1});
        else if (extraNext) pageRows.push({title: 'Следующая страница →', nav: 2});
        var again = function () { showPage(title, rows, page, back, extraNext); };
        choice(title, pageRows, back, function (a) {
            if (a.nav === -1) showPage(title, rows, page - 1, back, extraNext);
            else if (a.nav === 1) showPage(title, rows, page + 1, back, extraNext);
            else if (a.nav === 2) extraNext();
            else openItem(a.contentItem, again);
        });
    }
    function libraryList(title, path, back) {
        load(title, path, back, function (data) {
            if (!Array.isArray(data.items)) { report(title, 'Неожиданный формат списка.', back); return; }
            var rows = data.items.map(function (a) { return entry(a, false); }).filter(Boolean);
            showPage(title, rows, 0, back);
        });
    }
    function history(page) {
        var title = 'История просмотров';
        var back = page > 1 ? function () { history(page - 1); } : main;
        load(title, '/history?page=' + page + '&perpage=' + PAGE_SIZE, back, function (data) {
            if (!Array.isArray(data.history)) { report(title, 'Неожиданный формат истории.', back); return; }
            var rows = data.history.map(function (a) { return entry(a, true); }).filter(Boolean);
            var total = Number(data.pagination && data.pagination.total);
            var more = total > 0 ? page < total : data.history.length === PAGE_SIZE;
            showPage(title, rows, 0, back, more ? function () { history(page + 1); } : null);
        });
    }
    function movieCard(item) {
        var name = itemTitle(item), parts = name.split(/\s+\/\s+/);
        var ru = parts[0], original = parts.length > 1 ? parts.slice(1).join(' / ') : ru;
        var serial = /^(serial|docuserial|tvshow)$/.test(item.type);
        var year = /^\d{4}$/.test(String(item.year)) ? String(item.year) + '-01-01' : '';
        var imdb = String(item.imdb || item.imdb_id || '').replace(/^tt/, '');
        var card = { id: 'kinopub_' + id(item.id), title: ru, original_title: original,
            media_type: serial ? 'tv' : 'movie', overview: clean(item.plot),
            poster_path: '', backdrop_path: '', vote_average: Number(item.imdb_rating) || 0 };
        if (/^\d+$/.test(imdb) && Number(imdb) > 0) card.imdb_id = 'tt' + ('0000000' + imdb).slice(-Math.max(7, imdb.length));
        if (serial) { card.name = ru; card.original_name = original; card.first_air_date = year; card.number_of_seasons = 1; }
        else card.release_date = year;
        return card;
    }
    function findSource() {
        var plugins = Lampa.Manifest && Lampa.Manifest.plugins;
        if (!Array.isArray(plugins)) return null;
        for (var i = 0; i < plugins.length; i++) {
            var p = plugins[i];
            if (p && /kinopub|kino\s*pub|кинопаб/i.test(String(p.name || '')) && typeof p.onContextLauch === 'function') return p;
        }
        return null;
    }
    function openItem(item, back) {
        if (!item) { back(); return; }
        var title = itemTitle(item);
        choice(title, [{title: 'Открыть в KinoPub', subtitle: 'Поиск фильма или сериала в установленном плагине'}], back, function () {
            var source = findSource();
            if (!source) { report(title, 'Не найден источник KinoPub. Проверь, что старый плагин включён.', back); return; }
            try { source.onContextLauch(movieCard(item)); }
            catch (e) { report(title, 'Открытие источника не поддерживается этой версией Lampa.', back); }
        });
    }
    function init() {
        if (initialized) return;
        var menu = $('.menu .menu__list').eq(0);
        if (!menu.length) return;
        initialized = true;
        var button = $('<li class="menu__item selector my-kinopub-library"><div class="menu__ico"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 3v18M17 3v18M3 9h4m-4 6h4m10-6h4m-4 6h4"/></svg></div><div class="menu__text">Мой KinoPub</div></li>');
        button.on('hover:enter', main);
        menu.append(button);
    }
    if (window.appready) init();
    else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') init(); });
})();
