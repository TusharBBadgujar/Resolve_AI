(() => {
  const app = document.getElementById('protected-app');
  const screen = document.getElementById('auth-screen');
  const loading = document.getElementById('auth-loading');
  const notice = document.getElementById('auth-notice');
  const forms = [...document.querySelectorAll('.auth-form')];
  const params = new URLSearchParams(window.location.search);
  let resetToken = params.get('reset') || '';

  function showAuth(view, message = '', isError = false) {
    loading.hidden = true;
    app.hidden = true;
    screen.hidden = false;
    forms.forEach(form => { form.hidden = form.id !== `${view}-form`; });
    document.getElementById('auth-title').textContent = view === 'register'
      ? 'Create your workspace'
      : view === 'forgot'
        ? 'Reset your password'
        : view === 'verification'
          ? 'Verify your email'
        : view === 'reset'
          ? 'Choose a new password'
          : 'Sign in to your workspace';
    notice.textContent = message;
    notice.classList.toggle('is-error', isError);
    notice.hidden = !message;
  }

  async function sendJson(url, body, method = 'POST') {
    let response;
    try {
      response = await fetch(url, {
        method,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
    } catch (error) {
      if (window.Sentry) window.Sentry.captureException(error);
      throw error;
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || 'The request could not be completed. Please try again.');
      if (response.status >= 500 && window.Sentry) window.Sentry.captureException(error);
      throw error;
    }
    return result;
  }

  function setLoading(form, loading, text) {
    const button = form.querySelector('button[type="submit"]');
    if (!button) return;
    if (loading) {
      button.dataset.originalText = button.textContent;
      button.disabled = true;
      button.textContent = text || 'Please wait…';
      form.setAttribute('aria-busy', 'true');
    } else {
      button.disabled = false;
      button.textContent = button.dataset.originalText || button.textContent;
      form.removeAttribute('aria-busy');
    }
  }

  function readForm(form) {
    return Object.fromEntries(new FormData(form).entries());
  }

  async function handleForm(form, operation, loadingText) {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      notice.hidden = true;
      setLoading(form, true, loadingText);
      try {
        await operation(readForm(form));
        form.reset();
      } catch (error) {
        notice.textContent = error.message;
        notice.classList.add('is-error');
        notice.hidden = false;
      } finally {
        setLoading(form, false);
      }
    });
  }

  document.querySelectorAll('[data-auth-view]').forEach(button => {
    button.addEventListener('click', () => showAuth(button.dataset.authView));
  });

  handleForm(document.getElementById('login-form'), async data => {
    await sendJson('/api/auth/login', data);
    window.location.assign('/');
  }, 'Signing in…');

  handleForm(document.getElementById('register-form'), async data => {
    const result = await sendJson('/api/auth/register', data);
    showAuth('login', result.message);
  }, 'Creating account…');

  handleForm(document.getElementById('forgot-form'), async data => {
    const result = await sendJson('/api/auth/forgot-password', data);
    showAuth('login', result.message);
  }, 'Sending link…');

  handleForm(document.getElementById('verification-form'), async data => {
    const result = await sendJson('/api/auth/verification-email', data);
    showAuth('login', result.message);
  }, 'Sending link…');

  handleForm(document.getElementById('reset-form'), async data => {
    const result = await sendJson('/api/auth/reset-password', { ...data, token: resetToken });
    resetToken = '';
    window.history.replaceState({}, '', '/');
    showAuth('login', result.message);
  }, 'Updating password…');

  async function initializeAuth() {
    if (params.has('verify')) {
      const token = params.get('verify');
      window.history.replaceState({}, '', '/');
      try {
        const result = await sendJson('/api/auth/verify', { token });
        showAuth('login', result.message);
      } catch (error) {
        showAuth('login', error.message, true);
      }
      return;
    }
    if (resetToken) {
      window.history.replaceState({}, '', '/');
      showAuth('reset');
      return;
    }
    try {
      const response = await fetch('/api/auth/me', { credentials: 'same-origin' });
      if (!response.ok) {
        showAuth('login');
        return;
      }
      const result = await response.json();
      loading.hidden = true;
      app.hidden = false;
      screen.hidden = true;
      const email = document.getElementById('signed-in-email');
      if (email) email.textContent = result.user.email;
      try {
        const healthResponse = await fetch('/api/health');
        if (healthResponse.ok) {
          const health = await healthResponse.json();
          document.getElementById('database-warning').hidden = health.transactionsSupported;
        }
      } catch (error) {
        if (window.Sentry) window.Sentry.captureException(error);
      }
    } catch (error) {
      if (window.Sentry) window.Sentry.captureException(error);
      showAuth('login', 'Could not reach the server. Check your connection and try again.', true);
    }
  }

  const logoutButton = document.getElementById('btn-logout');
  logoutButton?.addEventListener('click', async () => {
    logoutButton.disabled = true;
    try {
      await sendJson('/api/auth/logout', {});
      window.location.assign('/');
    } catch (error) {
      logoutButton.disabled = false;
      window.alert(error.message);
    }
  });

  const deleteButton = document.getElementById('btn-delete-account');
  deleteButton?.addEventListener('click', async () => {
    if (!window.confirm('Permanently delete your account and all data in this workspace? This cannot be undone.')) return;
    const password = window.prompt('Enter your current password to confirm deletion:');
    if (password === null) return;
    deleteButton.disabled = true;
    try {
      await sendJson('/api/auth/account', { password }, 'DELETE');
      window.location.assign('/');
    } catch (error) {
      deleteButton.disabled = false;
      window.alert(error.message);
    }
  });

  async function initializeOptionalTelemetry() {
    const consent = localStorage.getItem('resolvai-telemetry-consent');
    const banner = document.getElementById('analytics-consent');
    if (consent === null) banner.hidden = false;
    if (consent !== 'accepted') return;

    try {
      const configResponse = await fetch('/api/config');
      if (!configResponse.ok) throw new Error(`Telemetry configuration returned HTTP ${configResponse.status}.`);
      const config = await configResponse.json();
      if (config.posthogKey) {
        const posthog = window.posthog = window.posthog || [];
        posthog._i = posthog._i || [];
        posthog.init = (key, options, name) => {
          const instance = name ? (posthog[name] = []) : posthog;
          instance.people = instance.people || [];
          'capture identify alias people.set people.set_once people.unset people.increment people.append people.remove people.group set_group reset get_distinct_id get_session_id get_property captureException'.split(' ')
            .forEach(method => {
              instance[method] = function () { instance.push([method].concat(Array.from(arguments))); };
            });
          const script = document.createElement('script');
          script.type = 'text/javascript';
          script.crossOrigin = 'anonymous';
          script.async = true;
          script.src = `${options.api_host.replace('.i.posthog.com', '-assets.i.posthog.com')}/static/array.js`;
          script.onerror = () => console.error('PostHog failed to load.');
          document.head.appendChild(script);
          posthog._i.push([key, options, name || 'posthog']);
        };
        posthog.init(config.posthogKey, {
          api_host: config.posthogHost,
          capture_pageview: true,
          person_profiles: 'identified_only'
        });
      }
      if (config.sentryDsn) {
        const sentryScript = document.createElement('script');
        sentryScript.src = 'https://browser.sentry-cdn.com/8.47.0/bundle.min.js';
        sentryScript.crossOrigin = 'anonymous';
        sentryScript.async = true;
        sentryScript.onload = () => {
          if (window.Sentry) window.Sentry.init({ dsn: config.sentryDsn, sendDefaultPii: false });
        };
        sentryScript.onerror = () => console.error('Sentry failed to load.');
        document.head.appendChild(sentryScript);
      }
    } catch (error) {
      console.error(`Optional telemetry could not be configured: ${error.message}`);
    }
  }

  document.getElementById('consent-accept').addEventListener('click', () => {
    localStorage.setItem('resolvai-telemetry-consent', 'accepted');
    document.getElementById('analytics-consent').hidden = true;
    void initializeOptionalTelemetry();
  });
  document.getElementById('consent-reject').addEventListener('click', () => {
    localStorage.setItem('resolvai-telemetry-consent', 'rejected');
    document.getElementById('analytics-consent').hidden = true;
  });

  void initializeAuth();
  void initializeOptionalTelemetry();
})();
