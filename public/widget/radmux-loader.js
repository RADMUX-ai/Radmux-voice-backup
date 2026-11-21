/**
 * RADMUX Embeddable Website AI Widget Loader (`radmux-loader.js`)
 *
 * Self-contained RTL multi-tenant website chat & ticket widget.
 * Usage:
 *   <script
 *     src="https://your-radmux-domain.com/widget/radmux-loader.js"
 *     data-radmux-key="wkey_arasb_prod_9f8e7d6c5b4a"
 *     defer
 *   ></script>
 */
(function (window, document) {
  'use strict';

  if (window.RadmuxWidget && window.RadmuxWidget.__loaded) {
    return;
  }

  var STORAGE_KEY_PREFIX = 'radmux_widget_session_v1_';

  function resolveScriptConfig() {
    var globalCfg = window.RADMUX_WIDGET_CONFIG || {};
    var scriptEl =
      document.currentScript ||
      document.querySelector('script[data-radmux-key]') ||
      document.querySelector('script[src*="radmux-loader.js"]');

    var widgetKey =
      globalCfg.publicWidgetKey ||
      (scriptEl && scriptEl.getAttribute('data-radmux-key')) ||
      '';

    var apiBaseUrl = globalCfg.apiBaseUrl || '';
    if (!apiBaseUrl && scriptEl && scriptEl.src) {
      try {
        var parsed = new URL(scriptEl.src, window.location.origin);
        apiBaseUrl = parsed.origin;
      } catch (_e) {
        apiBaseUrl = window.location.origin;
      }
    }
    if (!apiBaseUrl) {
      apiBaseUrl = window.location.origin;
    }

    return {
      publicWidgetKey: widgetKey.trim(),
      apiBaseUrl: apiBaseUrl.replace(/\/+$/, ''),
    };
  }

  function createWidgetController(options) {
    var publicWidgetKey = (options && options.publicWidgetKey) || '';
    var apiBaseUrl = ((options && options.apiBaseUrl) || window.location.origin).replace(
      /\/+$/,
      '',
    );

    if (!publicWidgetKey) {
      console.warn('[RADMUX Widget] Missing data-radmux-key or publicWidgetKey.');
      return null;
    }

    var state = {
      isOpen: false,
      activeTab: 'chat', // 'chat' | 'ticket'
      installation: {
        launcherTextFa: 'پشتیبانی و فروش آنلاین',
        welcomeMessageFa:
          'سلام! من دستیار هوشمند رادموکس هستم. سوال یا درخواست پشتیبانی دارید؟',
        primaryColorHex: '#0f766e',
        position: 'bottom-left',
        offlineTicketFallback: true,
      },
      sessionToken: null,
      visitorName: 'بازدیدکننده وب‌سایت',
      visitorPhone: '',
      messages: [],
      sending: false,
      errorText: null,
      ticketSubmittedCode: null,
    };

    try {
      var saved = window.localStorage.getItem(STORAGE_KEY_PREFIX + publicWidgetKey);
      if (saved) {
        var parsedSaved = JSON.parse(saved);
        if (parsedSaved && parsedSaved.sessionToken) {
          state.sessionToken = parsedSaved.sessionToken;
          state.visitorName = parsedSaved.visitorName || state.visitorName;
          state.visitorPhone = parsedSaved.visitorPhone || '';
          state.messages = Array.isArray(parsedSaved.messages) ? parsedSaved.messages : [];
        }
      }
    } catch (_e) {
      // Ignore storage access errors in restricted iframes
    }

    function persistSessionState() {
      try {
        if (state.sessionToken) {
          window.localStorage.setItem(
            STORAGE_KEY_PREFIX + publicWidgetKey,
            JSON.stringify({
              sessionToken: state.sessionToken,
              visitorName: state.visitorName,
              visitorPhone: state.visitorPhone,
              messages: state.messages.slice(-30),
            }),
          );
        } else {
          window.localStorage.removeItem(STORAGE_KEY_PREFIX + publicWidgetKey);
        }
      } catch (_e) {
        // Ignore storage errors
      }
    }

    var hostEl = document.createElement('div');
    hostEl.id = 'radmux-widget-host';
    hostEl.setAttribute('dir', 'rtl');
    document.body.appendChild(hostEl);

    function render() {
      var color = state.installation.primaryColorHex || '#0f766e';
      var posRight = state.installation.position === 'bottom-right';
      var sideStyle = posRight ? 'right: 20px;' : 'left: 20px;';

      var messagesHtml = '';
      if (state.messages.length === 0) {
        messagesHtml =
          '<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:12px;font-size:13px;line-height:1.7;color:#1e293b;">' +
          escapeHtml(state.installation.welcomeMessageFa) +
          '</div>';
      } else {
        for (var i = 0; i < state.messages.length; i++) {
          var m = state.messages[i];
          var isCustomer = m.senderType === 'customer';
          messagesHtml +=
            '<div style="margin-top:8px;display:flex;justify-content:' +
            (isCustomer ? 'flex-start' : 'flex-end') +
            ';">' +
            '<div style="max-width:85%;border-radius:12px;padding:10px 12px;font-size:13px;line-height:1.6;' +
            (isCustomer
              ? 'background:' + color + ';color:#ffffff;'
              : 'background:#f1f5f9;color:#0f172a;border:1px solid #cbd5e1;') +
            '">' +
            '<div style="font-size:11px;opacity:0.8;margin-bottom:4px;font-weight:600;">' +
            escapeHtml(m.senderName || (isCustomer ? 'شما' : 'دستیار هوشمند')) +
            '</div>' +
            '<div>' +
            escapeHtml(m.body) +
            '</div>' +
            '</div></div>';
        }
      }

      var errorHtml = state.errorText
        ? '<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:12px;">' +
          escapeHtml(state.errorText) +
          '</div>'
        : '';

      var bodyHtml = '';
      if (state.activeTab === 'chat') {
        bodyHtml =
          '<div id="radmux-widget-messages" style="height:280px;overflow-y:auto;padding:14px;background:#ffffff;">' +
          messagesHtml +
          errorHtml +
          '</div>' +
          '<form id="radmux-widget-chat-form" style="border-top:1px solid #e2e8f0;padding:10px;background:#f8fafc;display:flex;gap:8px;">' +
          '<input id="radmux-widget-input" type="text" required placeholder="سوال خود را بنویسید..." style="flex:1;padding:9px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;outline:none;" />' +
          '<button type="submit" ' +
          (state.sending ? 'disabled' : '') +
          ' style="background:' +
          color +
          ';color:#ffffff;border:none;border-radius:8px;padding:0 14px;font-size:13px;font-weight:600;cursor:pointer;">' +
          (state.sending ? '...' : 'ارسال') +
          '</button>' +
          '</form>';
      } else {
        bodyHtml =
          '<form id="radmux-widget-ticket-form" style="padding:14px;background:#ffffff;display:flex;flex-direction:column;gap:10px;">' +
          (state.ticketSubmittedCode
            ? '<div style="padding:12px;border-radius:8px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;font-size:12px;">تیکت شما با کد پیگیری <strong>' +
              escapeHtml(state.ticketSubmittedCode) +
              '</strong> ثبت شد.</div>'
            : '') +
          '<input id="radmux-ticket-name" type="text" required placeholder="نام و نام خانوادگی" value="' +
          escapeHtml(state.visitorName === 'بازدیدکننده وب‌سایت' ? '' : state.visitorName) +
          '" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;" />' +
          '<input id="radmux-ticket-title" type="text" required placeholder="موضوع درخواست یا تیکت" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;" />' +
          '<textarea id="radmux-ticket-desc" rows="3" required placeholder="شرح کامل درخواست یا شماره پیگیری..." style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;"></textarea>' +
          errorHtml +
          '<button type="submit" ' +
          (state.sending ? 'disabled' : '') +
          ' style="background:' +
          color +
          ';color:#ffffff;border:none;border-radius:8px;padding:10px;font-size:13px;font-weight:600;cursor:pointer;">ثبت رسمی تیکت پشتیبانی</button>' +
          '</form>';
      }

      hostEl.innerHTML =
        '<div style="position:fixed;bottom:20px;' +
        sideStyle +
        'z-index:2147483000;font-family:Vazirmatn,Tahoma,sans-serif;direction:rtl;">' +
        (state.isOpen
          ? '<div style="width:350px;max-width:calc(100vw - 40px);border-radius:16px;overflow:hidden;box-shadow:0 20px 45px rgba(15,23,42,0.22);border:1px solid #cbd5e1;background:#ffffff;margin-bottom:12px;">' +
            '<div style="background:' +
            color +
            ';color:#ffffff;padding:14px 16px;display:flex;align-items:center;justify-content:space-between;">' +
            '<div><div style="font-size:14px;font-weight:700;">' +
            escapeHtml(state.installation.launcherTextFa) +
            '</div><div style="font-size:11px;opacity:0.85;margin-top:2px;">پاسخگویی برخط با استناد به پایگاه دانش</div></div>' +
            '<button type="button" id="radmux-widget-close" aria-label="بستن ویجت" style="background:rgba(255,255,255,0.18);color:#ffffff;border:none;border-radius:8px;width:28px;height:28px;cursor:pointer;font-size:14px;">✕</button>' +
            '</div>' +
            '<div style="display:flex;background:#f1f5f9;border-bottom:1px solid #e2e8f0;padding:4px;gap:4px;">' +
            '<button type="button" id="radmux-tab-chat" style="flex:1;padding:6px;border:none;border-radius:6px;font-size:12px;font-weight:600;cursor:pointer;' +
            (state.activeTab === 'chat'
              ? 'background:#ffffff;color:#0f172a;box-shadow:0 1px 2px rgba(0,0,0,0.06);'
              : 'background:transparent;color:#64748b;') +
            '">گفتگوی هوشمند</button>' +
            (state.installation.offlineTicketFallback
              ? '<button type="button" id="radmux-tab-ticket" style="flex:1;padding:6px;border:none;border-radius:6px;font-size:12px;font-weight:600;cursor:pointer;' +
                (state.activeTab === 'ticket'
                  ? 'background:#ffffff;color:#0f172a;box-shadow:0 1px 2px rgba(0,0,0,0.06);'
                  : 'background:transparent;color:#64748b;') +
                '">ثبت تیکت</button>'
              : '') +
            '</div>' +
            bodyHtml +
            '</div>'
          : '') +
        '<button type="button" id="radmux-widget-launcher" aria-label="' +
        escapeHtml(state.installation.launcherTextFa) +
        '" style="background:' +
        color +
        ';color:#ffffff;border:none;border-radius:999px;padding:12px 20px;font-size:13px;font-weight:700;box-shadow:0 10px 25px rgba(15,23,42,0.2);cursor:pointer;display:flex;align-items:center;gap:8px;">' +
        '<span>💬</span><span>' +
        escapeHtml(state.installation.launcherTextFa) +
        '</span></button>' +
        '</div>';

      bindEvents();
    }

    function bindEvents() {
      var launcherBtn = document.getElementById('radmux-widget-launcher');
      if (launcherBtn) {
        launcherBtn.onclick = function () {
          state.isOpen = !state.isOpen;
          state.errorText = null;
          render();
        };
      }

      var closeBtn = document.getElementById('radmux-widget-close');
      if (closeBtn) {
        closeBtn.onclick = function () {
          state.isOpen = false;
          render();
        };
      }

      var tabChat = document.getElementById('radmux-tab-chat');
      if (tabChat) {
        tabChat.onclick = function () {
          state.activeTab = 'chat';
          state.errorText = null;
          render();
        };
      }

      var tabTicket = document.getElementById('radmux-tab-ticket');
      if (tabTicket) {
        tabTicket.onclick = function () {
          state.activeTab = 'ticket';
          state.errorText = null;
          render();
        };
      }

      var chatForm = document.getElementById('radmux-widget-chat-form');
      if (chatForm) {
        chatForm.onsubmit = function (ev) {
          ev.preventDefault();
          var inputEl = document.getElementById('radmux-widget-input');
          var text = inputEl ? inputEl.value.trim() : '';
          if (!text || state.sending) return;
          sendMessage(text);
        };
      }

      var ticketForm = document.getElementById('radmux-widget-ticket-form');
      if (ticketForm) {
        ticketForm.onsubmit = function (ev) {
          ev.preventDefault();
          var nameEl = document.getElementById('radmux-ticket-name');
          var titleEl = document.getElementById('radmux-ticket-title');
          var descEl = document.getElementById('radmux-ticket-desc');
          var customerName = nameEl ? nameEl.value.trim() : '';
          var title = titleEl ? titleEl.value.trim() : '';
          var description = descEl ? descEl.value.trim() : '';
          if (!customerName || !title || state.sending) return;
          submitTicket(customerName, title, description);
        };
      }
    }

    function normalizeInstallation(raw) {
      var prev = state.installation || {};
      var src = raw && typeof raw === 'object' ? raw : {};
      var normalizedPosition = src.position === 'bottom-right' ? 'bottom-right' : 'bottom-left';
      return {
        launcherTextFa:
          src.launcherTextFa ||
          src.widgetTitle ||
          prev.launcherTextFa ||
          'پشتیبانی و فروش آنلاین',
        welcomeMessageFa:
          src.welcomeMessageFa ||
          src.welcomeMessage ||
          prev.welcomeMessageFa ||
          'سلام! من دستیار هوشمند رادموکس هستم. سوال یا درخواست پشتیبانی دارید؟',
        primaryColorHex:
          src.primaryColorHex ||
          src.primaryColor ||
          prev.primaryColorHex ||
          '#0f766e',
        position: normalizedPosition,
        offlineTicketFallback:
          src.offlineTicketFallback !== undefined
            ? Boolean(src.offlineTicketFallback)
            : true,
      };
    }

    function fetchConfig() {
      fetch(
        apiBaseUrl +
          '/api/v1/public/widget/config?key=' +
          encodeURIComponent(publicWidgetKey),
        {
          method: 'GET',
          headers: {
            'X-Radmux-Widget-Key': publicWidgetKey,
          },
        },
      )
        .then(function (res) {
          return res.json();
        })
        .then(function (data) {
          if (data && data.ok && (data.installation || data.widget)) {
            state.installation = normalizeInstallation(data.installation || data.widget);
            render();
          }
        })
        .catch(function (_err) {
          // Keep default fallback styling if offline
        });
    }

    function ensureSession() {
      if (state.sessionToken) {
        return Promise.resolve(state.sessionToken);
      }
      return fetch(apiBaseUrl + '/api/v1/public/widget/session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Radmux-Widget-Key': publicWidgetKey,
        },
        body: JSON.stringify({
          publicWidgetKey: publicWidgetKey,
          visitorName: state.visitorName,
          visitorPhone: state.visitorPhone,
        }),
      })
        .then(function (res) {
          return res.json().then(function (body) {
            if (!res.ok || !body.ok) {
              throw new Error(
                (body && body.error && body.error.message) || 'خطا در ایجاد نشست ویجت',
              );
            }
            state.sessionToken = body.session.sessionToken;
            if (body.installation || body.widget) {
              state.installation = normalizeInstallation(body.installation || body.widget);
            }
            if (body.conversation && Array.isArray(body.conversation.messages)) {
              state.messages = body.conversation.messages;
            }
            persistSessionState();
            return state.sessionToken;
          });
        });
    }

    function sendMessage(text) {
      state.sending = true;
      state.errorText = null;
      render();

      ensureSession()
        .then(function (token) {
          return fetch(apiBaseUrl + '/api/v1/public/widget/messages', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + token,
              'X-Radmux-Widget-Key': publicWidgetKey,
            },
            body: JSON.stringify({
              sessionToken: token,
              body: text,
            }),
          });
        })
        .then(function (res) {
          return res.json().then(function (body) {
            if (!res.ok || !body.ok) {
              if (res.status === 401 || res.status === 403) {
                state.sessionToken = null;
                persistSessionState();
              }
              throw new Error(
                (body && body.error && body.error.message) || 'خطا در ارسال پیام',
              );
            }
            if (body.conversation && Array.isArray(body.conversation.messages)) {
              state.messages = body.conversation.messages;
            }
            persistSessionState();
          });
        })
        .catch(function (err) {
          state.errorText = err.message || 'خطا در برقراری ارتباط با سرور';
        })
        .finally(function () {
          state.sending = false;
          render();
        });
    }

    function submitTicket(customerName, title, description) {
      state.sending = true;
      state.errorText = null;
      state.ticketSubmittedCode = null;
      render();

      fetch(apiBaseUrl + '/api/v1/public/portal/tickets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Radmux-Widget-Key': publicWidgetKey,
        },
        body: JSON.stringify({
          publicWidgetKey: publicWidgetKey,
          customerName: customerName,
          title: title,
          description: description,
          category: 'general_inquiry',
          priority: 'medium',
        }),
      })
        .then(function (res) {
          return res.json().then(function (body) {
            if (!res.ok || !body.ok) {
              throw new Error(
                (body && body.error && body.error.message) || 'خطا در ثبت تیکت پشتیبانی',
              );
            }
            state.ticketSubmittedCode = body.ticket && body.ticket.ticketCode;
          });
        })
        .catch(function (err) {
          state.errorText = err.message || 'خطا در ثبت تیکت';
        })
        .finally(function () {
          state.sending = false;
          render();
        });
    }

    function revokeSession() {
      if (!state.sessionToken) return Promise.resolve();
      var token = state.sessionToken;
      state.sessionToken = null;
      state.messages = [];
      persistSessionState();
      render();
      return fetch(apiBaseUrl + '/api/v1/public/widget/session/revoke', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({ sessionToken: token }),
      }).catch(function () {});
    }

    render();
    fetchConfig();

    return {
      open: function () {
        state.isOpen = true;
        render();
      },
      close: function () {
        state.isOpen = false;
        render();
      },
      sendMessage: sendMessage,
      revokeSession: revokeSession,
      getState: function () {
        return state;
      },
    };
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  var autoCfg = resolveScriptConfig();
  var activeInstance = null;
  if (autoCfg.publicWidgetKey) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        activeInstance = createWidgetController(autoCfg);
      });
    } else {
      activeInstance = createWidgetController(autoCfg);
    }
  }

  window.RadmuxWidget = {
    __loaded: true,
    init: function (customOptions) {
      if (activeInstance && document.getElementById('radmux-widget-host')) {
        var existingHost = document.getElementById('radmux-widget-host');
        if (existingHost && existingHost.parentNode) {
          existingHost.parentNode.removeChild(existingHost);
        }
      }
      activeInstance = createWidgetController(customOptions || resolveScriptConfig());
      return activeInstance;
    },
    getInstance: function () {
      return activeInstance;
    },
  };
})(window, document);
