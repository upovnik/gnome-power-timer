# Power Timer — GNOME Shell Extension

Schedule **Lock**, **Suspend**, **Restart**, or **Power Off** in minutes directly from the GNOME Quick Settings **Power Off** menu, with a live countdown in the top bar.

## Screenshots

![Power Timer Preview](screenshots/ego-preview.png)

### Theme Previews

![Theme Previews](screenshots/themes-grid.png)

## Features

- Adds alarm buttons next to **Lock**, **Suspend**, **Restart…**, and **Power Off…** inside the Quick Settings **Power Off** menu.
- Simple inline minutes input (`Enter` or `✓` to start, `Esc` to close; supports decimal values like `0.5`, up to `1440` minutes).
- Live compact countdown (`15m` / `45s`) in the top bar with a quick-cancel popup menu.
- Executes **Power Off**, **Restart**, and **Suspend** directly via `org.freedesktop.login1` when the timer expires (without waiting for an extra 60-second confirmation prompt).
- Automatically adapts to your active GNOME Shell theme (Adwaita Light, Adwaita Dark, or custom Shell themes).
- **Lock-screen safe:** stays running in memory if the screen locks before the countdown finishes, while hiding all interactive UI elements and keyboard inputs on the lock screen.

## Supported GNOME Versions

- GNOME Shell **48**, **49**, **50**, **51**

## Installation

### From GNOME Extensions (recommended)
Install **Power Timer** from [extensions.gnome.org](https://extensions.gnome.org/).

### Manual / From Source
```bash
git clone https://github.com/upovnik/gnome-power-timer.git
cd gnome-power-timer
gnome-extensions pack --force --extra-source=LICENSE .
gnome-extensions install --force power-timer@upovnik.github.io.shell-extension.zip
```
Log out and log back in on Wayland, then enable the extension:
```bash
gnome-extensions enable power-timer@upovnik.github.io
```

---

## Описание на русском

**Power Timer** позволяет запланировать **блокировку экрана**, **спящий режим**, **перезагрузку** или **выключение** компьютера через заданное количество минут прямо из меню **Power Off** в Quick Settings GNOME.

### Возможности
- Добавляет компактные иконки будильника справа от пунктов **Lock**, **Suspend**, **Restart…** и **Power Off…**.
- Удобное поле ввода времени в минутах (`Enter` или `✓` для запуска, `Esc` для закрытия; поддерживаются дробные значения вроде `0.5`, максимум `1440` минут).
- Компактный таймер обратного отсчёта в верхней панели с быстрой отменой в один клик.
- Работает даже после автоблокировки экрана: таймер продолжает отсчёт в фоне, скрывая любые элементы интерфейса и ввода на экране блокировки.
- Использует системные стили текущей темы GNOME Shell (Adwaita Light/Dark и кастомные темы).

## License

GNU General Public License v3.0 or later — see [LICENSE](LICENSE).
