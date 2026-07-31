# Alloha

Онлайн-агрегатор **Alloha** (`ModuleConf`): несколько базовых URL и флаг **`reserve`** задаются в **`ModuleInvoke.Init`**. Конфигурацию безопаснее хранить в `init.conf`, не дублируя endpoint’ы в документации.

## Интерфейс

**`IModuleLoaded`**, **`IModuleOnline`**, **`IModuleOnlineSpider`**.

## Поведение

- **`Invoke`** всегда **`new(conf)`**.
- **`Spider`** использует идентификатор **`alloha-search`**.

## Глобальный поиск

**`with_search.Add("alloha")`**.

## Подпись качества

**`OnlineApiQuality`**: для **`e.balanser == "alloha"`** или **`"showyeng"`** подмешивается **`m4s`** из **`kitconf["Alloha"]`** при наличии → **` ~ 2160p`** или **` ~ 1080p`**.

## ShowyENG

Для карточек с исходным языком `en` модуль добавляет отдельный источник **ShowyENG**. Он использует тот же API и кэш Alloha, но показывает только перевод Alloha `id = 93` (`Оригинальный`). Для сериалов сезоны и серии без этой дорожки скрываются. Маршруты ShowyENG отклоняют другой язык и другой ID перевода, поэтому русскую дорожку нельзя открыть подменой параметра.

## Конфигурация

Секция в `init.conf`: **`Alloha`** (`ModuleConf`).

По умолчанию в коде: **`displayindex = 325`**, **`httpversion = 2`**, **`rch_access`**, **`stream_access`**, **`reserve = true`**.

## HTTP

| Маршрут | Назначение |
|---------|------------|
| **`lite/alloha`** | Основная выдача. |
| **`lite/alloha/video`**, **`lite/alloha/video.m3u8`** | Видео / HLS. |
| **`lite/alloha-search`** | Поиск. |
| **`lite/showyeng`** | Английская оригинальная дорожка Alloha. |
| **`lite/showyeng/video`**, **`lite/showyeng/video.m3u8`** | Видео / HLS ShowyENG. |

## Файлы

**`ModInit.cs`**, **`Controller.cs`**, **`OnlineApi.cs`**, **`Model.cs`**.
