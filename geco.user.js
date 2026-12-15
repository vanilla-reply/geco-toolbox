// ==UserScript==
// @name         Geco-T Booking Modal(2025)
// @namespace    https://geco.reply.com/
// @version      3.37
// @description  Tweaks for our precious Geco
// @author       sku, fsf, dkr, pna, fro, dor, r.allenstein@reply.de, o.poglitsch@reply.de
// @match        https://geco.reply.com/*
// @match        https://geco.reply.eu/*
// @downloadURL  https://github.com/vanilla-reply/geco-toolbox/raw/refs/heads/main/geco.user.js
// @updateURL    https://github.com/vanilla-reply/geco-toolbox/raw/refs/heads/main/geco.user.js
// @grant        GM_info
// @grant        GM_getValue
// @grant        GM_setValue
// @noframes
// ==/UserScript==
// == Changelog ========================================================================================================
// 3.37         Clear start and end time when the booked hours of a day drop to 0
//              Fix width and arrow position of office select box
//              Add setting to show the work package field (hidden by default)
//              Move text after the ticket number from the ticket field to the task description
//              Add project PART-TIME (6) to the project blacklist
// 3.36         Keep manually entered end times instead of overwriting them with the calculated one
// 3.35         Fix width of ticket input box

/*jshint multistr:true */

// ---------------------------------------------------------------------------------------------------------------
// URL params / debug
// ---------------------------------------------------------------------------------------------------------------
var debug;
var params = {};
var start = window.location.href.indexOf("?");
var parts = window.location.href.substring(start + 1).split('&');

for (var i = 0; i < parts.length; i++) {
    var nv = parts[i].split('=');
    if (!nv[0]) continue;
    params[nv[0]] = nv[1] || true;
}

if (params.debugBeauty === "true") {
    debug = true;
}

debug && console.log("debugging mode on Beautifier.");

// ---------------------------------------------------------------------------------------------------------------
// user config
// ---------------------------------------------------------------------------------------------------------------
var GecoConfigDefaults = {
    dayStartTime: '08:30',
    dayEndTime: '17:30',
    breakMinutes: 45,
    breakMode: 'auto',
    enableFixedEndTime: true,
    showPackage: false,
    defaultOfficeId: '2',
    projectBlacklist: [6, 7] // 6 = PART-TIME, 7 = OTHER ABSENCES
};

var GecoConfig = {
    version: typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version ? GM_info.script.version : '3.27',

    get: function(key) {
        if (typeof GM_getValue === 'undefined') {
            return GecoConfigDefaults[key];
        }

        return GM_getValue(key, GecoConfigDefaults[key]);
    },

    set: function(key, value) {
        if (typeof GM_setValue === 'undefined') {
            return;
        }

        GM_setValue(key, value);
    },

    getDayStartTime: function() {
        return this.get('dayStartTime');
    },

    getDayEndTime: function() {
        return this.get('dayEndTime');
    },

    getBreakMinutes: function() {
        var value = parseInt(this.get('breakMinutes'), 10);
        return isNaN(value) ? GecoConfigDefaults.breakMinutes : value;
    },

    getBreakMode: function() {
        var value = this.get('breakMode');

        if (value !== 'fixed' && value !== 'auto') {
            return GecoConfigDefaults.breakMode;
        }

        return value;
    },

    getBreakMinutesForHours: function(totalHours) {
        if (this.getBreakMode() === 'fixed') {
            return this.getBreakMinutes();
        }

        return totalHours <= 9 ? 30 : 45;
    },

    getProjectBlacklist: function() {
        var value = this.get('projectBlacklist');

        if (typeof value === 'string') {
            try {
                value = JSON.parse(value);
            } catch (e) {
                value = null;
            }
        }

        if (!$.isArray(value)) {
            return GecoConfigDefaults.projectBlacklist.slice();
        }

        var ids = [];

        for (var i = 0; i < value.length; i++) {
            var id = parseInt(value[i], 10);

            if (!isNaN(id)) {
                ids.push(id);
            }
        }

        return ids;
    },

    isFixedEndTimeEnabled: function() {
        var value = this.get('enableFixedEndTime');
        return value === true || value === 'true';
    },

    isPackageVisible: function() {
        var value = this.get('showPackage');
        return value === true || value === 'true';
    },

    saveFromDialog: function($dialog) {
        this.set('dayStartTime', $dialog.find('input[name="dayStartTime"]').val());
        this.set('dayEndTime', $dialog.find('input[name="dayEndTime"]').val());
        this.set('defaultOfficeId', $dialog.find('select[name="defaultOfficeId"]').val());
        this.set('breakMinutes', parseInt($dialog.find('input[name="breakMinutes"]').val(), 10));
        this.set('breakMode', $dialog.find('input[name="breakMode"]:checked').val());
        this.set('enableFixedEndTime', $dialog.find('input[name="enableFixedEndTime"]').is(':checked'));
        this.set('showPackage', $dialog.find('input[name="showPackage"]').is(':checked'));
    },

    reset: function() {
        this.set('dayStartTime', GecoConfigDefaults.dayStartTime);
        this.set('dayEndTime', GecoConfigDefaults.dayEndTime);
        this.set('defaultOfficeId', GecoConfigDefaults.defaultOfficeId);
        this.set('breakMinutes', GecoConfigDefaults.breakMinutes);
        this.set('breakMode', GecoConfigDefaults.breakMode);
        this.set('enableFixedEndTime', GecoConfigDefaults.enableFixedEndTime);
        this.set('showPackage', GecoConfigDefaults.showPackage);
    },

    getDefaultOfficeId: function() {
        return this.get('defaultOfficeId');
    }
};

// ---------------------------------------------------------------------------------------------------------------
// main geco extension
// ---------------------------------------------------------------------------------------------------------------
var GecoExtension = {
    options: {
        version: GecoConfig.version,
        oldLineExpr: /^([^;]*)?;([^;]*)?;([0-9,.]*);(.*)$/,
        oldLineSplitter: '|',
        lineExpr: /^([^;]*)?;([^;]*)?;([0-9,.]*);([^;]*);(.+)$/,
        lineSplitter: '|',
        autofiller: {
            'db': ['', '', 1, 'Daily Business', '']
        }
    },

    dataStorage: null,
    intervalId: null,
    summaryObserver: null,
    officeOptionsCache: null,
    officeRequestObserverInitialized: false,

    run: function() {
        var self = this;

        this._observeOfficeRequest();

        setInterval(function() {
            if ($('.page__content').length) {
                self._init();
            }
        }, 500);
    },

    _init: function() {
        if ($('#geco-extension').length) return;

        this._addExtensionEnableCheckbox();
        this._applyStyles();

        if (parseInt(this._getCookie('geco-extension'))) {
            this._enableExtension();
        }
    },

    _setCookie: function(cname, cvalue, exdays) {
        var d = new Date();
        d.setTime(d.getTime() + (exdays * 24 * 60 * 60 * 1000));
        var expires = "expires=" + d.toUTCString();
        document.cookie = cname + "=" + cvalue + "; " + expires;
    },

    _getCookie: function(cname) {
        var name = cname + "=";
        var ca = document.cookie.split(';');

        for (var i = 0; i < ca.length; i++) {
            var c = ca[i];

            while (c.charAt(0) == ' ') {
                c = c.substring(1);
            }

            if (c.indexOf(name) === 0) {
                return c.substring(name.length, c.length);
            }
        }

        return "";
    },

    _applyStyles: function() {
        if ($('#geco-fe-styles').length) return;

        var styles = '<style type="text/css" id="geco-fe-styles"> \
            .geco-fe-enabled .editbox { width: 360px !important; max-width: 360px !important; padding-bottom: 0; } \
            .geco-fe-enabled .editbox p { width: 65px; } \
            .geco-fe-enabled .editbox input[type="text"], .geco-fe-enabled .editbox textarea { width: 280px !important; } \
            .geco-fe-enabled .editbox input[type="text"][disabled], .geco-fe-enabled .editbox textarea[disabled] { color: #999 !important; } \
            .geco-fe-enabled .editbox input.readonly { border-color: white; box-shadow: none; padding: 2px 0 0; height: 20px; margin-left: -10px; } \
            .geco-fe-enabled .editbox .selectbox { width: 289px !important; margin-left: -1px; background-position-x: 267px; } \
            .geco-fe-enabled .editbox .selectbox #btn-office { width: 264px; } \
            .geco-fe-enabled .table__cell[data-status="1"] { background-color: #54C9EA !important; border-width: 0; color: white; } \
            .geco-fe-enabled .table__cell[data-status="2"] { background-color: #79c143 !important; border-width: 0; color: white; } \
            .geco-fe-enabled .table__cell[data-status="3"] { background-color: #F06EAA !important; border-width: 0; color: white; } \
            .geco-fe-enabled .table__cell[data-status="1"] > div, .table__cell[data-status="2"] > div, .table__cell[data-status="3"] > div { color: white; } \
            .geco-fe-enabled .table__cell > div input, .geco-fe-enabled .table__cell > div textarea { color: black; } \
            .geco-fe-enabled .task-extension { overflow: hidden; position: relative; text-align: left; padding: 5px 10px 0px 77px; margin: -5px -10px -10px -10px; } \
            .geco-fe-enabled .task-extension.current { background-color: rgba(121,193,67,0.6) !important; } \
            .geco-fe-enabled .task-extension a.icon { position: absolute; width: 40px; height: 12px; left: 10px; color: #000; font-size: 9px; opacity: 0.65; overflow: hidden; text-decoration: none; } \
            .geco-fe-enabled .task-extension a.icon:hover { opacity: 1; } \
            .geco-fe-enabled .task-extension a.icon.copy { top: 11px; } \
            .geco-fe-enabled .task-extension a.icon.cut { top: 28px; } \
            .geco-fe-enabled .task-extension a.icon.delete { top: 45px; } \
            .geco-fe-enabled .task-extension a.icon.paste { top: 11px; } \
            .geco-fe-enabled .editbox .editbox__field:nth-child(even) .task-extension { background-color: rgba(121,193,67,0.1); } \
            .geco-fe-enabled .editbox .editbox__field:nth-child(odd) .task-extension { background-color: rgba(121,193,67,0.2); } \
            .geco-fe-enabled .task-extension input.inputbox.ticket { width: 90px !important; margin-right: 3px; margin-bottom: 5px; } \
            .geco-fe-enabled .task-extension input.inputbox.package { width: 130px !important; margin-bottom: 5px; } \
            .geco-fe-enabled.geco-fe-hide-package .task-extension input.inputbox.package { display: none; } \
            .geco-fe-enabled.geco-fe-hide-package .task-extension input.inputbox.ticket { width: 235px !important; } \
            .geco-fe-enabled.geco-fe-hide-package .task-extension input.inputbox.hours { margin-right: 0; } \
            .geco-fe-enabled .task-extension input.inputbox.hours { width: 30px !important; margin-right: 3px; margin-bottom: 5px; } \
            .geco-fe-enabled .task-extension input.inputbox.task { width: 280px !important; margin-right: 3px; margin-bottom: 5px; } \
            .geco-fe-enabled .task-extension input.inputbox.epicKey { background-color: #efefef; width: 60px !important; margin-right: 3px; margin-bottom: 5px; display: none; } \
            .geco-fe-enabled .table--hours .activity__lev1 .table__cell, .geco-fe-enabled .table--activity .activity__lev1 { background-color: rgba(0,0,0,.1); } \
            .geco-fe-enabled .table--hours .activity__lev2 .table__cell, .geco-fe-enabled .table--activity .activity__lev2 { background-color: rgba(0,0,0,.05); } \
            .geco-fe-enabled .table--hours .table__cell--summary + .table__cell::after { content: ""; width: 2px; background-color: #bababa; height: 100%; display: block; top: 0; position: absolute; margin-left: -1px; } \
            .geco-fe-enabled .table__cell.current-day { background-color: rgb(241,78,79); } \
            .geco-fe-enabled .table--hours .table__cell.current-day { background-color: rgba(241,78,79,0.2); } \
            .geco-fe-enabled .table--hours .activity__lev1 .table__cell.current-day { background-color: #e5c4c6; } \
            .geco-fe-enabled .table--hours .activity__lev2 .table__cell.current-day { background-color: #f2cfd1; } \
            .geco-fe-enabled .table__cell.current-day b, .geco-fe-enabled .table__cell.current-day i { color: #FFF !important; } \
            .geco-fe-enabled #notes-to-add.inactive { background-color: #efefef; height: 24px; } \
            .geco-fe-enabled #notes-to-add.inactive:focus { height: 50px; } \
            .geco-fe-checkbox-container { position: absolute; font-size: 11px; display: flex; align-items: center; gap: 3px; margin-top: -5px; } \
            .geco-fe-checkbox-container input#geco-extension { float: left; margin-top: 0; } \
            .geco-fe-checkbox-container label[for="geco-extension"] { display: inline-block; padding:0 0 0 3px; line-height: normal; } \
            .geco-fe-checkbox-container strong.geco { color: #a2a2a2; } \
            .geco-fe-checkbox-container strong.geco span { color: #79c143; } \
            .geco-fe-settings-button { border: 0; background: transparent; cursor: pointer; font-size: 16px; line-height: 16px; padding: 0 0 0 5px; vertical-align: middle; } \
            .geco-fe-settings-button:hover { opacity: 0.75; } \
            .geco-fe-settings-overlay { position: fixed; z-index: 99998; left: 0; top: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.35); } \
            .geco-fe-settings-dialog { position: fixed; z-index: 99999; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 390px; background: #fff; border-radius: 4px; box-shadow: 0 2px 18px rgba(0,0,0,0.35); padding: 16px; color: #333; font-size: 13px; text-align: left; } \
            .geco-fe-settings-dialog h3 { margin: 0 0 12px 0; font-size: 16px; line-height: 20px; } \
            .geco-fe-settings-dialog label { display: block; margin: 10px 0 4px 0; line-height: normal; } \
            .geco-fe-settings-dialog input[type="text"], .geco-fe-settings-dialog input[type="number"], .geco-fe-settings-dialog select { width: 100%; box-sizing: border-box; padding: 5px; } \
            .geco-fe-settings-dialog .geco-fe-settings-checkbox { margin-top: 12px; } \
            .geco-fe-settings-dialog .geco-fe-settings-checkbox input { margin-right: 5px; } \
            .geco-fe-settings-dialog .geco-fe-settings-radio { margin: 0; padding-top: 0; font-weight: normal; } \
            .geco-fe-settings-dialog .geco-fe-settings-radio input { margin-right: 5px; } \
            .geco-fe-settings-dialog .geco-fe-settings-hint { color: #777; font-size: 11px; margin-top: 8px; line-height: 15px; } \
            .geco-fe-settings-dialog .geco-fe-settings-actions { text-align: right; margin-top: 16px; } \
            .geco-fe-settings-dialog button { margin-left: 6px; cursor: pointer; } \
        </style>';

        $('head').append(styles);
    },

    _addExtensionEnableCheckbox: function() {
        var self = this;
        var cVal = parseInt(this._getCookie('geco-extension'));
        var $chkbox = $('<input type="checkbox" value="1" id="geco-extension" />');

        if (cVal) {
            $chkbox.prop('checked', true);
        }

        $chkbox.on('change.geco', function() {
            var isChecked = $(this).is(':checked');
            isChecked ? self._enableExtension() : self._disableExtension();
            self._setCookie('geco-extension', isChecked ? 1 : 0, 30);
        });

        $chkbox.insertBefore('.page__content .tables-wrap .timesheet-action');
        $chkbox.wrap('<div class="geco-fe-checkbox-container"></div>');
        $chkbox.after('<label for="geco-extension">Enable <strong class="geco">ge<span>co</span></strong> frontend extension (v' + this.options.version + ')</label>');
        $chkbox.closest('.geco-fe-checkbox-container').append('<button type="button" class="geco-fe-settings-button" title="GECO Toolbox settings">⚙</button>');
        $chkbox.closest('.geco-fe-checkbox-container').on('click.geco', '.geco-fe-settings-button', $.proxy(this._openSettingsDialog, this));
    },

    _observeOfficeRequest: function() {
        var self = this;

        if (this.officeRequestObserverInitialized) {
            return;
        }

        this.officeRequestObserverInitialized = true;

        if (typeof XMLHttpRequest === 'undefined') {
            return;
        }

        var originalOpen = XMLHttpRequest.prototype.open;
        var originalSend = XMLHttpRequest.prototype.send;

        XMLHttpRequest.prototype.open = function(method, url) {
            this._gecoOfficeRequestUrl = url;
            return originalOpen.apply(this, arguments);
        };

        XMLHttpRequest.prototype.send = function(body) {
            var xhr = this;

            xhr.addEventListener('load', function() {
                var url = xhr._gecoOfficeRequestUrl ? String(xhr._gecoOfficeRequestUrl) : '';

                if (url.indexOf('/WebServiceAD/GeCo.asmx/GetOfficeOrderedByUserCountry_1_0') === -1) {
                    return;
                }

                self._handleOfficeResponse(xhr.responseText);
            });

            return originalSend.apply(this, arguments);
        };
    },

    _handleOfficeResponse: function(responseText) {
        var response;
        var options = [];

        if (!responseText) {
            return;
        }

        try {
            response = JSON.parse(responseText);
        } catch (e) {
            return;
        }

        if (!response || !$.isArray(response.d)) {
            return;
        }

        $.each(response.d, function(i, item) {
            options.push({
                key: typeof item.Key === 'undefined' ? '' : String(item.Key),
                value: typeof item.Value === 'undefined' ? '' : String(item.Value)
            });
        });

        this.officeOptionsCache = options;
        this._refreshSettingsOfficeOptions();
    },

    _openSettingsDialog: function() {
        $('.geco-fe-settings-overlay, .geco-fe-settings-dialog').remove();

        var fixedEndTimeChecked = GecoConfig.isFixedEndTimeEnabled() ? ' checked="checked"' : '';
        var showPackageChecked = GecoConfig.isPackageVisible() ? ' checked="checked"' : '';
        var fixedBreakChecked = GecoConfig.getBreakMode() === 'fixed' ? ' checked="checked"' : '';
        var autoBreakChecked = GecoConfig.getBreakMode() === 'auto' ? ' checked="checked"' : '';
        var officeOptionsHtml = this._getOfficeOptionsHtml();

        var $overlay = $('<div class="geco-fe-settings-overlay"></div>');
        var $dialog = $('' +
            '<div class="geco-fe-settings-dialog">' +
            '<h3>GECO Toolbox Settings</h3>' +

            '<label for="geco-fe-default-office">Default office</label>' +
            '<select id="geco-fe-default-office" name="defaultOfficeId">' +
            officeOptionsHtml +
            '</select>' +

            '<div class="geco-fe-settings-hint geco-fe-office-loading-hint" style="display:none;">' +
            'Office values are not loaded yet. Open a booking cell once so GECO loads them, then this dropdown will update automatically.' +
            '</div>' +

            '<label class="geco-fe-settings-checkbox">' +
            '<input type="checkbox" name="showPackage"' + showPackageChecked + ' /> Show work package field' +
            '</label>' +

            '<label for="geco-fe-day-start-time">Start time</label>' +
            '<input type="text" id="geco-fe-day-start-time" name="dayStartTime" value="' + GecoConfig.getDayStartTime() + '" placeholder="08:30" />' +

            '<label for="geco-fe-day-end-time">End time</label>' +
            '<input type="text" id="geco-fe-day-end-time" name="dayEndTime" value="' + GecoConfig.getDayEndTime() + '" placeholder="17:30" />' +

            '<label class="geco-fe-settings-checkbox">' +
            '<input type="checkbox" name="enableFixedEndTime"' + fixedEndTimeChecked + ' /> Use fixed end time' +
            '</label>' +

            '<div class="geco-fe-settings-hint">' +
            'If fixed end time is enabled, the configured end time will always be used. ' +
            'If it is disabled, the end time will be calculated from start time + booked hours + break. ' +
            'The booked hours are read from the daily summary.' +
            '</div>' +

            '<div class="geco-fe-break-rule-settings"' + (GecoConfig.isFixedEndTimeEnabled() ? ' style="display:none;"' : '') + '>' +
            '<label>Break rule</label>' +

            '<label class="geco-fe-settings-radio">' +
            '<input type="radio" name="breakMode" value="auto"' + autoBreakChecked + ' /> Automatic: up to 9h = 30 minutes, over 9h = 45 minutes' +
            '</label>' +

            '<label class="geco-fe-settings-radio">' +
            '<input type="radio" name="breakMode" value="fixed"' + fixedBreakChecked + ' /> Use fixed break duration' +
            '</label>' +

            '<label for="geco-fe-break-minutes">Fixed break duration in minutes</label>' +
            '<input type="number" id="geco-fe-break-minutes" name="breakMinutes" value="' + GecoConfig.getBreakMinutes() + '" min="0" step="1" />' +
            '</div>' +

            '<div class="geco-fe-settings-actions">' +
            '<button type="button" class="btn-flat geco-fe-settings-reset">Reset</button>' +
            '<button type="button" class="btn-flat geco-fe-settings-cancel">Cancel</button>' +
            '<button type="button" class="btn-flat btn-flat--blue geco-fe-settings-save">Save</button>' +
            '</div>' +
            '</div>'
        );

        $('body').append($overlay).append($dialog);

        this._refreshSettingsOfficeOptions();

        $overlay.on('click.geco', $.proxy(this._closeSettingsDialog, this));
        $dialog.on('click.geco', '.geco-fe-settings-cancel', $.proxy(this._closeSettingsDialog, this));
        $dialog.on('click.geco', '.geco-fe-settings-save', $.proxy(this._saveSettingsDialog, this));
        $dialog.on('click.geco', '.geco-fe-settings-reset', $.proxy(this._resetSettingsDialog, this));
        $dialog.on('change.geco', 'input[name="enableFixedEndTime"]', function() {
            $dialog.find('.geco-fe-break-rule-settings').toggle(!$(this).is(':checked'));
        });
    },

    _getOfficeOptionsHtml: function() {
        var selectedOfficeId = GecoConfig.getDefaultOfficeId();

        if (this.officeOptionsCache && this.officeOptionsCache.length) {
            return this._createOfficeOptionsHtml(this.officeOptionsCache, selectedOfficeId);
        }

        return '<option value="' + selectedOfficeId + '" selected="selected">Waiting for office values...</option>';
    },

    _refreshSettingsOfficeOptions: function() {
        var $dialogOfficeSelect = $('#geco-fe-default-office');

        if (!$dialogOfficeSelect.length) {
            return;
        }

        if (!this.officeOptionsCache || !this.officeOptionsCache.length) {
            $dialogOfficeSelect.prop('disabled', true);
            $('.geco-fe-office-loading-hint').show();
            return;
        }

        $dialogOfficeSelect
            .html(this._createOfficeOptionsHtml(this.officeOptionsCache, GecoConfig.getDefaultOfficeId()))
            .prop('disabled', false);

        $('.geco-fe-office-loading-hint').hide();
    },

    _createOfficeOptionsHtml: function(options, selectedOfficeId) {
        var html = '';

        $.each(options, function(i, option) {
            var selected = option.key === selectedOfficeId ? ' selected="selected"' : '';

            html += '<option value="' + option.key + '"' + selected + '>' + option.value + '</option>';
        });

        return html;
    },

    _closeSettingsDialog: function() {
        $('.geco-fe-settings-overlay, .geco-fe-settings-dialog').remove();
    },

    _saveSettingsDialog: function() {
        var $dialog = $('.geco-fe-settings-dialog');
        var breakMinutes = $dialog.find('input[name="breakMinutes"]').val();

        if (!this._isValidTime($dialog.find('input[name="dayStartTime"]').val())) {
            alert('Please enter a valid start time in HH:MM format, e.g. 08:30.');
            return;
        }

        if (!this._isValidTime($dialog.find('input[name="dayEndTime"]').val())) {
            alert('Please enter a valid end time in HH:MM format, e.g. 17:30.');
            return;
        }

        if ($dialog.find('select[name="defaultOfficeId"]').is(':disabled')) {
            alert('Office values are still loading. Please wait until the dropdown is available.');
            return;
        }

        if (!breakMinutes.match(/^\d+$/)) {
            alert('Please enter a valid break duration in minutes, e.g. 45.');
            return;
        }

        if (!$dialog.find('input[name="breakMode"]:checked').length) {
            alert('Please select a break rule.');
            return;
        }

        GecoConfig.saveFromDialog($dialog);
        this._applyPackageVisibility();
        this._closeSettingsDialog();

        if ($('body').hasClass('geco-fe-enabled')) {
            this._fillDayTimes();
        }
    },

    _resetSettingsDialog: function() {
        GecoConfig.reset();
        this._applyPackageVisibility();
        this._closeSettingsDialog();
        this._openSettingsDialog();
    },

    _isValidTime: function(value) {
        return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
    },

    // Only hides the field, so work packages of existing entries are kept when saving.
    _applyPackageVisibility: function() {
        $('body').toggleClass('geco-fe-hide-package', !GecoConfig.isPackageVisible());
    },

    _enableExtension: function() {
        this._applyPackageVisibility();
        this._highlightCurrentDay();
        this._observeSummaryHours();

        $('body').addClass('geco-fe-enabled');

        var self = this;

        $(document).off('keydown');

        this.intervalId = setInterval(function() {
            var $editbox = $('.table--hours .table__cell.openend-cell .editbox:not(.geco-fe-extended)');

            if ($editbox.length && !$editbox.hasClass('geco-fe-extended')) {
                self.$editbox = $editbox;
                self.$editbox.addClass('geco-fe-extended');
                self._extendInputFields();
            }
        }, 200);
    },

    _disableExtension: function() {
        clearInterval(this.intervalId);

        if (this.summaryObserver) {
            this.summaryObserver.disconnect();
            this.summaryObserver = null;
        }

        $('.editbox .task-extension').parent().remove();
        $('button.button-action.btn-days-conf-save').remove();
        $('select.geco-fe-confirm-filter').remove();

        $('#modal-month-conf').off('change.geco');

        $('body').removeClass('geco-fe-enabled');
    },

    _highlightCurrentDay: function() {
        var d = new Date();
        var monthStr = d.toLocaleString(navigator.language || 'en', { "month": "long" }) + ' ' + (d.getYear() + 1900);
        var idx = 0;

        if ($('#ts-navigation input').val() !== monthStr) {
            return;
        }

        $('.table--days .table__cell').each(function(i) {
            var day = $(this).find('b').text();

            if (day == d.getDate()) {
                idx = i;
            }
        });

        idx += 1;

        $('.table--days .table__cell:nth-child(' + idx + ')').addClass('current-day');
        $('.table--hours .table__row .table__cell:nth-child(' + idx + ')').addClass('current-day');
    },

    _extendInputFields: function(noFieldFocus) {
        var $ta = this.$editbox.find('#notes-to-add');
        var $hours = this.$editbox.find('#hours-to-add');
        var text = $.trim($ta.val());
        var lines = text.split(this.options.lineSplitter);
        var isDisabled = ($ta.prop('disabled'));
        var r;
        var ticket;
        var package;
        var hours;
        var task;
        var epicKey;
        var self = this;

        this._applyDefaultOffice();

        if (text.length > 0 && text.match(this.options.oldLineExpr)) {
            lines = text.split(this.options.oldLineSplitter);

            var wasModified = false;

            for (var l = 0; l < (lines.length - 1); l++) {
                if (lines[l].match(this.options.lineExpr)) {
                    continue;
                }

                r = lines[l].match(this.options.oldLineExpr);
                ticket = (r && r[2] != '0') ? r[2] : '';
                package = (r && r[1] != '0') ? r[1] : '';
                hours = r ? r[3] : '';
                task = r ? r[4] : '';
                epicKey = '';

                lines[l] = this._createLine(ticket, package, hours, task, epicKey);
                wasModified = true;
            }

            if (wasModified) {
                text = lines.join(this.options.lineSplitter);
                $ta.val(text);
                this.$editbox.parent().first().addClass('modified');

                if (this.$editbox.parent().find('i.marker').length === 0) {
                    this.$editbox.parent().first().append($('<i class="marker"></i>'));
                }

                $('.alert.alert--modified').show();
            }
        }

        if ($hours.prop('tagName') == 'SELECT' || (text.length > 0 && !text.match(this.options.lineExpr))) {
            return;
        }

        this.$editbox.off('click.geco', 'a.icon.delete');
        this.$editbox.off('click.geco', 'a.icon.cut, a.icon.copy');
        this.$editbox.off('click.geco', 'a.icon.paste');

        this.$editbox.on('click.geco', 'a.icon.delete', $.proxy(this._deleteEntry, this));
        this.$editbox.on('click.geco', 'a.icon.cut, a.icon.copy', $.proxy(this._copyOrCutEntry, this));
        this.$editbox.on('click.geco', 'a.icon.paste', $.proxy(this._pasteEntry, this));

        this.$editbox.find('#hours-to-add').addClass('readonly').attr('readonly', 'readonly');
        $ta.addClass('inactive');

        this.$editbox.find('.task-extension').closest('.editbox__field').remove();

        for (var l2 = 0; l2 < lines.length; l2++) {
            if (lines[l2] !== '') {
                r = lines[l2].match(this.options.lineExpr);
                ticket = (r && r[2] != '0') ? r[2] : '';
                package = (r && r[1] != '0') ? r[1] : '';
                hours = r ? r[3] : '';
                task = r ? r[4] : '';
                epicKey = r ? (r[5] && r[5] != '0' ? r[5] : '') : '';
            } else {
                hours = task = ticket = package = epicKey = '';

                if (isDisabled) {
                    continue;
                }
            }

            var $te = $('<div class="task-extension"></div>');

            $te.append('<input type="text" name="epicKey" class="inputbox epicKey inactive" value="' + epicKey + '" placeholder="Epic-Key" readonly="readonly" />');
            $te.append('<input type="text" name="ticket" class="inputbox ticket" value="' + ticket + '" placeholder="Ticket" />');
            $te.append('<input type="text" name="hours" class="inputbox hours" value="' + hours + '" placeholder="h" />');
            $te.append('<input type="text" name="package" class="inputbox package" value="' + package + '" placeholder="Work package (optional)" />');
            $te.append('<input type="text" name="task" class="inputbox task" value="' + task + '" placeholder="Task description" />');

            if (l2 < lines.length - 1) {
                $te.append('<a href="javascript:;" class="icon copy" title="Copy current entry" tabindex="-1">Copy</a>');
                $te.append('<a href="javascript:;" class="icon cut" title="Cut current entry" tabindex="-1">Cut</a>');
                $te.append('<a href="javascript:;" class="icon delete" title="Delete current entry" tabindex="-1">Delete</a>');
            } else if (this.dataStorage) {
                $te.append('<a href="javascript:;" class="icon paste" title="Paste entry">Paste</a>');
            }

            if (l2 == lines.length - 1) {
                $te.find('input.package').on('blur.geco', $.proxy(this._autofill, this));
                $te.addClass('current');
            }

            $te.insertAfter(this.$editbox.find('.editbox__field').last());
            $te.wrap('<div class="editbox__field"></div>');

            if (isDisabled) {
                $te.find('input[type="text"]').prop('disabled', true);
            }
        }

        setTimeout(function() {
            self.$editbox.find('.editbox__field:last .task-extension input.ticket').focus();
        }, 300);

        $(document).off('keyup.geco blur.geco', '.task-extension input');
        $(document).off('click.geco', '.task-extension input');
        $(document).off('paste.geco', '.task-extension input.ticket');

        $(document).on('keyup.geco blur.geco', '.task-extension input', $.proxy(this._inputChange, this));
        $(document).on('click.geco', '.task-extension input', $.proxy(this._inputClick, this));
        $(document).on('paste.geco', '.task-extension input.ticket', $.proxy(this._ticketPaste, this));
    },

    _autofill: function(e) {
        var $fld = $(e.currentTarget);
        var $parent = $fld.parent();
        var v = $fld.val();

        if (!this.options.autofiller || !this.options.autofiller[v]) {
            return;
        }

        var aValues = this.options.autofiller[v];

        $parent.find('input.package').val(aValues[0]);
        $parent.find('input.ticket').val(aValues[1]);
        $parent.find('input.hours').val(aValues[2]);
        $parent.find('input.task').val(aValues[3]);
        $parent.find('input.epicKey').val(aValues[4]);

        this._updateText();
        this._extendInputFields();
    },

    _createLine: function(ticket, package, hours, task, epicKey) {
        if (ticket === '') ticket = '0';
        if (package === '') package = '0';
        if (epicKey === '') epicKey = '0';

        return package + ';' + ticket + ';' + hours + ';' + task + ';' + epicKey;
    },

    _applyDefaultOffice: function() {
        var $office = this.$editbox ? this.$editbox.find('#office-to-add') : $();

        if (!$office.length) {
            return;
        }

        if ($office.val() === '') {
            $office.val(GecoConfig.getDefaultOfficeId());
        }
    },

    _hideEditBox: function() {
        this.$editbox = null;
        $(document).click();
    },

    _deleteEntry: function(e) {
        if (confirm('Delete entry?')) {
            $(e.currentTarget).closest('.editbox__field').remove();
            this._updateText();
        }

        return false;
    },

    _copyOrCutEntry: function(e) {
        var $te = $(e.currentTarget).parent();
        var cutEntry = $(e.currentTarget).hasClass('cut');

        this.dataStorage = {
            ticket: $te.find('input.ticket').val(),
            package: $te.find('input.package').val(),
            hours: $te.find('input.hours').val(),
            task: $te.find('input.task').val(),
            epicKey: $te.find('input.epicKey').val()
        };

        if (cutEntry) {
            $te.closest('.editbox__field').remove();
            this._updateText();
        } else {
            $(e.currentTarget).text('Copied!');
        }

        this._extendInputFields();

        e.preventDefault();

        return false;
    },

    _pasteEntry: function(e) {
        var $notes = this.$editbox.find('#notes-to-add');
        var ds = this.dataStorage;

        if (!ds) {
            return;
        }

        var t = this._createLine(ds.ticket, ds.package, ds.hours, ds.task, ds.epicKey) + this.options.lineSplitter;

        $notes.val($notes.val() + t);

        this._extendInputFields();

        return false;
    },

    _filterInput: function(type, val) {
        if (type.match(/hours/)) {
            return val.replace(/[^0-9.\,]/g, '');
        }

        return val.replace(/[;|]/g, '');
    },

    _inputChange: function(e) {
        var $this = $(e.currentTarget);
        var val = $this.val();
        var filteredVal = this._filterInput($this.attr('class'), val);

        if (val != filteredVal) {
            $this.val(filteredVal);
        }

        if ($this.hasClass('task')) {
            var ticketMatch = filteredVal.match(/^([A-Za-z][A-Za-z0-9]*-\d+)\s+(.*)$/);
            var $ticket = $this.closest('.task-extension').find('input.ticket');

            if (ticketMatch && $ticket.val() === '') {
                $ticket.val(ticketMatch[1]);
                $this.val(ticketMatch[2]);
            }
        }

        if ($this.hasClass('ticket')) {
            var wasFocused = document.activeElement === $this[0];

            // While typing, continue in the task field, so the rest of the description ends up there.
            if (this._moveTicketTextToTask($this) && wasFocused) {
                var $task = $this.closest('.task-extension').find('input.task');

                $task.focus();
                $task[0].setSelectionRange($task.val().length, $task.val().length);
            }
        }

        if (e && e.which == 13) {
            var $nextInput = $this.nextAll('input:visible').first();

            if ($nextInput.length) {
                $nextInput.focus();
            } else {
                this._updateText();
                this._extendInputFields();
            }
        } else if (e && e.which == 27) {
            this._hideEditBox();
        }

        this._updateText();
    },

    _moveTicketTextToTask: function($ticket) {
        var match = $ticket.val().match(/^\s*([A-Za-z][A-Za-z0-9]*-\d+)\s+(\S.*)$/);
        var $task = $ticket.closest('.task-extension').find('input.task');

        if (!match || $task.val() !== '') {
            return false;
        }

        $ticket.val(match[1]);
        $task.val(this._filterInput('text', match[2]));

        return true;
    },

    _ticketPaste: function(e) {
        var self = this;
        var $ticket = $(e.currentTarget);

        // The pasted text is only available in the field after the paste event.
        // Ticket and task are both filled then, so continue with the hours.
        setTimeout(function() {
            if (self._moveTicketTextToTask($ticket)) {
                $ticket.closest('.task-extension').find('input.hours').focus();
                self._updateText();
            }
        }, 0);
    },

    _inputClick: function(e) {
        var val = $(e.currentTarget).val();
        var m = val.match(/([A-Z]*-\d*)/i);
    },

    _convertTime: function(n) {
        return (typeof n == "string") ? Globalize.parseFloat(n) : n;
    },

    _formatTime: function(n) {
        if (!Globalize) return n.replace(/\./, ',');

        if (typeof n == "string") {
            n = Globalize.parseFloat(n);
        }

        return Globalize.format(n, 'n2');
    },

    _refreshEntryActions: function() {
        var hasClipboardData = !!this.dataStorage;

        this.$editbox.find('.task-extension').each(function() {
            var $te = $(this);
            var hours = $.trim($te.find('input.hours').val());
            var task = $.trim($te.find('input.task').val());
            var hasValidEntry = hours !== '' && task !== '';
            var isCurrentEntry = $te.hasClass('current');

            if (hasValidEntry) {
                $te.find('a.icon.paste').remove();

                if (!$te.find('a.icon.copy').length) {
                    $te.append('<a href="javascript:;" class="icon copy" title="Copy current entry" tabindex="-1">Copy</a>');
                    $te.append('<a href="javascript:;" class="icon cut" title="Cut current entry" tabindex="-1">Cut</a>');
                    $te.append('<a href="javascript:;" class="icon delete" title="Delete current entry" tabindex="-1">Delete</a>');
                }

                return;
            }

            $te.find('a.icon.copy, a.icon.cut, a.icon.delete').remove();

            if (isCurrentEntry && hasClipboardData && !$te.find('a.icon.paste').length) {
                $te.append('<a href="javascript:;" class="icon paste" title="Paste entry">Paste</a>');
            }
        });
    },

    _updateText: function() {
        var t = '';
        var hoursSum = 0;
        var self = this;

        if (!this.$editbox.length) {
            console.log('no editbox found!');
            return;
        }

        this.$editbox.find('.task-extension').each(function() {
            var $t = $(this);
            var ticket = self._filterInput('ticket', $t.find('input.ticket').val());
            var package = self._filterInput('text', $t.find('input.package').val());
            var hours = self._filterInput('hours', $t.find('input.hours').val());
            var task = self._filterInput('text', $t.find('input.task').val());
            var epicKey = self._filterInput('epicKey', $t.find('input.epicKey').val());

            if (hours) {
                hoursSum += self._convertTime(hours);
            }

            if (hours !== '' && task !== '') {
                t += self._createLine(ticket, package, hours, task, epicKey) + self.options.lineSplitter;
            }
        });

        var newNotesValue = $.trim(t);
        var oldNotesValue = this.$editbox.find('#notes-to-add').val();

        this.$editbox.find('#notes-to-add').val(newNotesValue);
        this.$editbox.find('#hours-to-add').val(hoursSum > 0 ? self._formatTime(hoursSum) : '');

        if (oldNotesValue !== newNotesValue) {
            this._refreshEntryActions();
        }

        setTimeout(function() {
            self._fillDayTimes();
        }, 200);
    },

    _observeSummaryHours: function() {
        var self = this;
        var $summaryCells = $('.table--summary .table__cell[data-day]');

        if (this.summaryObserver) {
            this.summaryObserver.disconnect();
            this.summaryObserver = null;
        }

        if (!$summaryCells.length || typeof MutationObserver === 'undefined') {
            return;
        }

        this.summaryObserver = new MutationObserver(function(mutations) {
            $.each(mutations, function(i, mutation) {
                var $cell = $(mutation.target).closest('.table--summary .table__cell[data-day]');

                if (!$cell.length) {
                    return;
                }

                var day = parseInt($cell.data('day'), 10);

                if (!day) {
                    return;
                }

                self._updateDayEndTimeFromSummary(day);
            });
        });

        $summaryCells.each(function() {
            self.summaryObserver.observe(this, {
                childList: true,
                characterData: true,
                subtree: true
            });
        });

        $summaryCells.each(function() {
            var day = parseInt($(this).data('day'), 10);

            if (day) {
                self._updateDayEndTimeFromSummary(day);
            }
        });
    },

    _getSummaryHoursForDay: function(day) {
        var $summaryCell = $('.table--summary .table__cell[data-day="' + day + '"]');

        if (!$summaryCell.length) {
            return 0;
        }

        var text = $.trim($summaryCell.text());

        if (!text) {
            return 0;
        }

        text = text.replace(/[^\d,.]/g, '');

        if (!text) {
            return 0;
        }

        var total;

        if (typeof Globalize !== 'undefined' && Globalize.parseFloat) {
            total = Globalize.parseFloat(text);
        } else {
            total = parseFloat(text.replace(',', '.'));
        }

        if (isNaN(total)) {
            return 0;
        }

        return total;
    },

    _getBlacklistedHoursForDay: function(day) {
        var blacklist = GecoConfig.getProjectBlacklist();

        if (!blacklist.length) {
            return 0;
        }

        var $cells = $('.table--hours .table__cell[data-day="' + day + '"][data-id]');

        if (!$cells.length) {
            return 0;
        }

        var excluded = 0;

        $cells.each(function() {
            var $cell = $(this);
            var dataId = $cell.attr('data-id');

            if (!dataId || dataId === '0') {
                return;
            }

            var $projectSub = $('.ts-project-sub[data-id="' + dataId + '"]');

            if (!$projectSub.length) {
                return;
            }

            var projectId = parseInt($projectSub.attr('data-project-id'), 10);

            if (isNaN(projectId) || $.inArray(projectId, blacklist) === -1) {
                return;
            }

            var hoursStr = $cell.attr('data-hours-saved');

            if (!hoursStr) {
                hoursStr = $.trim($cell.find('.value').text());
            }

            if (!hoursStr) {
                return;
            }

            hoursStr = String(hoursStr).replace(/[^\d,.\-]/g, '');

            if (!hoursStr) {
                return;
            }

            var cellHours = parseFloat(hoursStr.replace(',', '.'));

            if (!isNaN(cellHours) && cellHours > 0) {
                excluded += cellHours;
            }
        });

        return excluded;
    },

    _clearTimeInput: function($input) {
        if ($input.val() !== '') {
            $input.val('');
            $input.trigger('change');
            $input.trigger('focusout');
        }
    },

    _updateDayEndTimeFromSummary: function(day) {
        function timeToMinutes(time) {
            var parts = time.split(':');
            return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
        }

        function toHHMM(totalMinutes) {
            var h = Math.floor(totalMinutes / 60);
            var m = totalMinutes % 60;

            return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
        }

        var $startInput = $('#dayStartTime' + day);
        var $endInput = $('#dayEndTime' + day);

        if (!$startInput.length || !$endInput.length) {
            return;
        }

        var isHoliday = $startInput.data('holiday') === true || $startInput.data('holiday') === 'true';

        if (isHoliday) {
            return;
        }

        var grossHours = this._getSummaryHoursForDay(day);
        var blacklistedHours = this._getBlacklistedHoursForDay(day);
        var totalHours = grossHours - blacklistedHours;

        if (totalHours < 0) {
            totalHours = 0;
        }

        if (grossHours > 0) {
            $startInput.data('gecoHadHours', true);
        } else if ($startInput.data('gecoHadHours')) {
            // Only clear when hours were removed, so times entered before booking any hours are kept.
            $startInput.data('gecoHadHours', false);
            this._clearTimeInput($startInput);
            this._clearTimeInput($endInput);
            return;
        }

        if (grossHours > 0 && totalHours <= 0) {
            this._clearTimeInput($startInput);
            this._clearTimeInput($endInput);
            return;
        }

        if (!totalHours || isNaN(totalHours) || totalHours <= 0) {
            return;
        }

        var startTime = $startInput.val();

        if (!startTime) {
            startTime = GecoConfig.getDayStartTime();

            $startInput.val(startTime);
            $startInput.trigger('change');
            $startInput.trigger('focusout');
        }

        if (!this._isValidTime(startTime)) {
            return;
        }

        var dayStart = timeToMinutes(startTime);
        var breakMinutes = GecoConfig.getBreakMinutesForHours(totalHours);
        var endMin = dayStart + Math.round(totalHours * 60) + breakMinutes;
        var newEnd = GecoConfig.isFixedEndTimeEnabled() ? GecoConfig.getDayEndTime() : toHHMM(endMin);

        // An existing end time that this script did not set itself was entered manually: keep it.
        // Clearing the field switches the day back to the automatic end time.
        var currentEnd = $.trim($endInput.val());
        var lastAutoEnd = $endInput.data('gecoAutoEndTime');

        if (currentEnd !== '' && currentEnd !== newEnd && currentEnd !== lastAutoEnd) {
            return;
        }

        $endInput.data('gecoAutoEndTime', newEnd);

        if (currentEnd !== newEnd) {
            $endInput.val(newEnd);
            $endInput.trigger('change');
            $endInput.trigger('focusout');
        }
    },

    _fillDayTimes: function() {
        var self = this;

        $('.table--summary .table__cell[data-day]').each(function() {
            var day = parseInt($(this).data('day'), 10);

            if (day) {
                self._updateDayEndTimeFromSummary(day);
            }
        });
    }
};

// ---------------------------------------------------------------------------------------------------------------
// bootstrap
// ---------------------------------------------------------------------------------------------------------------
(function() {
    function waitForJQuery() {
        if (typeof jQuery === 'undefined') {
            window.setTimeout(waitForJQuery, 100);
        } else {
            jQuery(function() {
                GecoExtension.run();
            });
        }
    }

    waitForJQuery();
})();