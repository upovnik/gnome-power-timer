import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';

const LOGIN1_BUS = 'org.freedesktop.login1';
const LOGIN1_PATH = '/org/freedesktop/login1';
const LOGIN1_IFACE = 'org.freedesktop.login1.Manager';

const MAX_MINUTES = 1440;

const ACTIONS = {
    lock: {
        label: 'Lock',
        login1Method: null,
    },
    suspend: {
        label: 'Suspend',
        login1Method: 'Suspend',
    },
    reboot: {
        label: 'Restart',
        login1Method: 'Reboot',
    },
    poweroff: {
        label: 'Power Off',
        login1Method: 'PowerOff',
    },
};

/**
 * Format a remaining duration in seconds as MM:SS or H:MM:SS.
 */
function formatDetailedCountdown(totalSeconds) {
    const secs = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(secs / 3600);
    const minutes = Math.floor((secs % 3600) / 60);
    const seconds = secs % 60;
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    if (hours > 0)
        return `${hours}:${mm}:${ss}`;
    return `${mm}:${ss}`;
}

/**
 * Format a compact top-bar label (e.g. 15m or 45s).
 */
function formatCompactCountdown(totalSeconds) {
    const secs = Math.max(0, Math.floor(totalSeconds));
    if (secs >= 60)
        return `${Math.ceil(secs / 60)}m`;
    return `${secs}s`;
}

export default class PowerTimerExtension extends Extension {
    enable() {
        this._attachedButtons = [];
        this._powerMenu = null;
        this._openStateId = 0;
        this._sessionModeId = 0;
        this._cancellable = new Gio.Cancellable();

        this._lockItem = null;
        this._separator = null;
        this._inputItem = null;
        this._inputHeader = null;
        this._entry = null;
        this._statusItem = null;
        this._statusLabel = null;

        this._indicator = null;
        this._panelLabel = null;
        this._panelStatusItem = null;

        this._pendingAction = null;
        this._activeAction = null;
        this._deadlineUs = 0;

        this._tickId = 0;
        this._focusIdleId = 0;
        this._initIdleId = 0;

        this._createPanelIndicator();
        this._attachToPowerMenu();

        this._sessionModeId = Main.sessionMode.connect('updated', () => {
            this._onSessionModeUpdated();
        });
        this._onSessionModeUpdated();
    }

    disable() {
        // This extension uses the 'unlock-dialog' session mode strictly to keep
        // an active countdown timer running if the screen locks before expiry.
        // All UI elements, buttons, and keyboard inputs are hidden while locked.
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
        if (this._focusIdleId) {
            GLib.source_remove(this._focusIdleId);
            this._focusIdleId = 0;
        }
        if (this._initIdleId) {
            GLib.source_remove(this._initIdleId);
            this._initIdleId = 0;
        }

        this._activeAction = null;
        this._deadlineUs = 0;

        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }

        if (this._sessionModeId) {
            Main.sessionMode.disconnect(this._sessionModeId);
            this._sessionModeId = 0;
        }

        if (this._powerMenu && this._openStateId) {
            this._powerMenu.disconnect(this._openStateId);
            this._openStateId = 0;
        }

        for (const {btn} of this._attachedButtons)
            btn.destroy();
        this._attachedButtons = [];

        this._lockItem?.destroy();
        this._lockItem = null;

        this._separator?.destroy();
        this._separator = null;

        this._entry?.destroy();
        this._entry = null;
        this._inputHeader?.destroy();
        this._inputHeader = null;
        this._inputItem?.destroy();
        this._inputItem = null;

        this._statusLabel?.destroy();
        this._statusLabel = null;
        this._statusItem?.destroy();
        this._statusItem = null;

        this._panelLabel?.destroy();
        this._panelLabel = null;
        this._panelStatusItem?.destroy();
        this._panelStatusItem = null;
        this._indicator?.destroy();
        this._indicator = null;

        this._powerMenu = null;
        this._pendingAction = null;
    }

    _onSessionModeUpdated() {
        const locked = Main.sessionMode.isLocked;
        if (locked) {
            this._hideInput();
            if (this._indicator) {
                this._indicator.menu?.close(false);
                this._indicator.visible = false;
            }
            if (this._lockItem)
                this._lockItem.visible = false;
            for (const {btn} of this._attachedButtons)
                btn.visible = false;
            if (this._separator)
                this._separator.visible = false;
            if (this._statusItem)
                this._statusItem.visible = false;
            return;
        }

        if (this._lockItem)
            this._lockItem.visible = true;
        for (const {btn} of this._attachedButtons)
            btn.visible = true;
        this._syncUi();
    }

    _createPanelIndicator() {
        this._indicator = new PanelMenu.Button(0.5, 'Power Timer', false);

        const box = new St.BoxLayout({
            style_class: 'power-timer-panel-box',
        });
        const icon = new St.Icon({
            icon_name: 'alarm-symbolic',
            style_class: 'system-status-icon power-timer-panel-icon',
        });
        this._panelLabel = new St.Label({
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'power-timer-panel-label',
        });

        box.add_child(icon);
        box.add_child(this._panelLabel);
        this._indicator.add_child(box);

        this._panelStatusItem = new PopupMenu.PopupMenuItem('', {
            reactive: false,
            can_focus: false,
        });
        this._indicator.menu.addMenuItem(this._panelStatusItem);
        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._indicator.menu.addAction('Cancel Timer', () => this._cancelTimer());

        this._indicator.visible = false;
        Main.panel.addToStatusArea('power-timer', this._indicator, 0, 'right');
    }

    _attachToPowerMenu() {
        const systemItem = Main.panel.statusArea.quickSettings?._system?._systemItem;
        if (!systemItem?.menu || !systemItem.child) {
            if (!this._initIdleId) {
                this._initIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    this._initIdleId = 0;
                    this._attachToPowerMenu();
                    return GLib.SOURCE_REMOVE;
                });
            }
            return;
        }

        const shutdownItem = systemItem.child
            .get_children()
            .find(child => child.menu === systemItem.menu);
        if (!shutdownItem || !Array.isArray(shutdownItem._items) || shutdownItem._items.length < 3)
            return;

        this._powerMenu = systemItem.menu;

        this._lockItem = new PopupMenu.PopupMenuItem('Lock');
        this._lockItem.connect('activate', () => {
            SystemActions.getDefault().activateLockScreen();
            Main.panel.closeQuickSettings();
        });
        this._powerMenu.addMenuItem(this._lockItem, 0);

        const targetEntries = [
            {item: this._lockItem, actionId: 'lock'},
            {item: shutdownItem._items[0], actionId: 'suspend'},
            {item: shutdownItem._items[1], actionId: 'reboot'},
            {item: shutdownItem._items[2], actionId: 'poweroff'},
        ];

        for (const {item, actionId} of targetEntries) {
            if (!item)
                continue;
            const action = ACTIONS[actionId];
            const btn = new St.Button({
                icon_name: 'alarm-symbolic',
                style_class: 'icon-button flat power-timer-alarm-btn',
                x_expand: true,
                y_expand: false,
                x_align: Clutter.ActorAlign.END,
                y_align: Clutter.ActorAlign.CENTER,
                can_focus: true,
                accessible_name: `Schedule ${action.label}`,
            });
            btn.connect('clicked', () => this._toggleInputForAction(actionId));
            item.add_child(btn);
            this._attachedButtons.push({item, btn, actionId});
        }

        this._buildMenuControls();

        this._openStateId = this._powerMenu.connect('open-state-changed', (_menu, isOpen) => {
            if (!isOpen)
                this._hideInput();
        });

        this._onSessionModeUpdated();
    }

    _buildMenuControls() {
        this._separator = new PopupMenu.PopupSeparatorMenuItem();
        this._separator.visible = false;
        this._powerMenu.addMenuItem(this._separator);

        this._inputItem = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            activate: false,
        });
        const inputBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'power-timer-input-box',
            x_expand: true,
        });
        this._inputHeader = new St.Label({
            style_class: 'power-timer-input-header',
        });

        const inputRow = new St.BoxLayout({
            style_class: 'power-timer-input-row',
            x_expand: true,
        });
        this._entry = new St.Entry({
            style_class: 'power-timer-entry',
            hint_text: '30',
            can_focus: true,
        });
        const unitLabel = new St.Label({
            text: 'min',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'power-timer-unit-label',
        });
        const goBtn = new St.Button({
            icon_name: 'object-select-symbolic',
            style_class: 'icon-button default power-timer-go-btn',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
            can_focus: true,
            accessible_name: 'Start Timer',
        });
        const closeInputBtn = new St.Button({
            icon_name: 'window-close-symbolic',
            style_class: 'icon-button flat power-timer-cancel-btn',
            y_align: Clutter.ActorAlign.CENTER,
            can_focus: true,
            accessible_name: 'Close Timer Input',
        });

        inputRow.add_child(this._entry);
        inputRow.add_child(unitLabel);
        inputRow.add_child(goBtn);
        inputRow.add_child(closeInputBtn);

        inputBox.add_child(this._inputHeader);
        inputBox.add_child(inputRow);
        this._inputItem.add_child(inputBox);
        this._inputItem.visible = false;
        this._powerMenu.addMenuItem(this._inputItem);

        this._entry.clutter_text.connect('activate', () => this._submitMinutes());
        this._entry.clutter_text.connect('text-changed', () => {
            this._entry?.remove_style_class_name('power-timer-entry-error');
        });
        this._entry.clutter_text.connect('key-press-event', (_actor, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this._hideInput();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        goBtn.connect('clicked', () => this._submitMinutes());
        closeInputBtn.connect('clicked', () => this._hideInput());

        this._statusItem = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            activate: false,
        });
        const statusBox = new St.BoxLayout({
            style_class: 'power-timer-status-box',
            x_expand: true,
        });
        const statusIcon = new St.Icon({
            icon_name: 'alarm-symbolic',
            style_class: 'power-timer-status-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._statusLabel = new St.Label({
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'power-timer-status-label',
        });
        const cancelBtn = new St.Button({
            icon_name: 'window-close-symbolic',
            style_class: 'icon-button flat power-timer-cancel-btn',
            y_align: Clutter.ActorAlign.CENTER,
            can_focus: true,
            accessible_name: 'Cancel Timer',
        });
        cancelBtn.connect('clicked', () => this._cancelTimer());

        statusBox.add_child(statusIcon);
        statusBox.add_child(this._statusLabel);
        statusBox.add_child(cancelBtn);
        this._statusItem.add_child(statusBox);
        this._statusItem.visible = false;
        this._powerMenu.addMenuItem(this._statusItem);
    }

    _toggleInputForAction(actionId) {
        if (this._pendingAction === actionId && this._inputItem?.visible) {
            this._hideInput();
            return;
        }
        this._pendingAction = actionId;
        if (this._inputHeader)
            this._inputHeader.text = `${ACTIONS[actionId].label} in:`;
        if (this._entry) {
            this._entry.text = '';
            this._entry.remove_style_class_name('power-timer-entry-error');
        }
        if (this._inputItem)
            this._inputItem.visible = true;

        this._syncUi();

        if (this._focusIdleId) {
            GLib.source_remove(this._focusIdleId);
            this._focusIdleId = 0;
        }
        this._focusIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._focusIdleId = 0;
            if (!Main.sessionMode.isLocked)
                this._entry?.grab_key_focus();
            return GLib.SOURCE_REMOVE;
        });
    }

    _hideInput() {
        if (this._focusIdleId) {
            GLib.source_remove(this._focusIdleId);
            this._focusIdleId = 0;
        }
        this._pendingAction = null;
        if (this._inputItem)
            this._inputItem.visible = false;
        if (this._entry) {
            this._entry.text = '';
            this._entry.remove_style_class_name('power-timer-entry-error');
        }
        this._syncUi();
    }

    _submitMinutes() {
        if (!this._pendingAction || !this._entry)
            return;

        const raw = this._entry.get_text().trim().replace(',', '.');
        const minutes = Number(raw);
        if (!raw || !Number.isFinite(minutes) || minutes <= 0 || minutes > MAX_MINUTES) {
            this._entry.add_style_class_name('power-timer-entry-error');
            this._entry.grab_key_focus();
            return;
        }

        const actionId = this._pendingAction;
        this._startTimer(actionId, minutes);
        this._hideInput();
    }

    _startTimer(actionId, minutes) {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
        this._activeAction = actionId;
        this._deadlineUs = GLib.get_monotonic_time() + Math.round(minutes * 60 * 1_000_000);

        this._tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => this._onTick());
        this._syncUi();
    }

    _cancelTimer() {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
        this._activeAction = null;
        this._deadlineUs = 0;
        this._syncUi();
    }

    _onTick() {
        const remainingSec = this._getRemainingSeconds();
        if (remainingSec <= 0) {
            const actionId = this._activeAction;
            this._tickId = 0;
            this._activeAction = null;
            this._deadlineUs = 0;
            this._syncUi();
            if (actionId)
                this._executeAction(actionId);
            return GLib.SOURCE_REMOVE;
        }

        this._syncUi();
        return GLib.SOURCE_CONTINUE;
    }

    _getRemainingSeconds() {
        if (!this._activeAction || !this._deadlineUs)
            return 0;
        const diffUs = this._deadlineUs - GLib.get_monotonic_time();
        return Math.max(0, Math.ceil(diffUs / 1_000_000));
    }

    _syncUi() {
        if (Main.sessionMode.isLocked)
            return;

        const hasTimer = this._activeAction !== null;
        const hasInput = Boolean(this._inputItem?.visible);

        if (this._separator)
            this._separator.visible = hasTimer || hasInput;

        if (this._statusItem)
            this._statusItem.visible = hasTimer;

        if (hasTimer) {
            const remSec = this._getRemainingSeconds();
            const label = ACTIONS[this._activeAction].label;
            const detailed = `${label} in ${formatDetailedCountdown(remSec)}`;
            if (this._statusLabel)
                this._statusLabel.text = detailed;
            if (this._panelLabel)
                this._panelLabel.text = formatCompactCountdown(remSec);
            if (this._panelStatusItem)
                this._panelStatusItem.label.text = detailed;
            if (this._indicator)
                this._indicator.visible = true;
        } else if (this._indicator) {
            this._indicator.menu?.close(false);
            this._indicator.visible = false;
        }

        for (const {btn, actionId} of this._attachedButtons) {
            const isHighlighted =
                this._activeAction === actionId || (hasInput && this._pendingAction === actionId);
            if (isHighlighted) {
                btn.add_style_class_name('default');
                btn.remove_style_class_name('flat');
            } else {
                btn.remove_style_class_name('default');
                btn.add_style_class_name('flat');
            }
        }
    }

    _executeAction(actionId) {
        Main.panel.closeQuickSettings();

        if (actionId === 'lock') {
            Main.screenShield?.lock(true);
            return;
        }

        const action = ACTIONS[actionId];
        if (!action?.login1Method)
            return;

        this._callLogin1(action.login1Method, actionId);
    }

    _callLogin1(methodName, actionId) {
        Gio.DBus.system.call(
            LOGIN1_BUS,
            LOGIN1_PATH,
            LOGIN1_IFACE,
            methodName,
            new GLib.Variant('(b)', [false]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            this._cancellable,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch (err) {
                    if (err.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        return;
                    console.error(`[power-timer] login1 ${methodName} failed: ${err.message}`);
                    if (actionId === 'suspend') {
                        try {
                            SystemActions.getDefault().activateSuspend();
                        } catch (fallbackErr) {
                            console.error(`[power-timer] fallback suspend failed: ${fallbackErr.message}`);
                        }
                    }
                }
            }
        );
    }
}
