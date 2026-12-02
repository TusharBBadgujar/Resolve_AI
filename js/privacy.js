document.getElementById('change-consent').addEventListener('click', () => {
  localStorage.removeItem('resolvai-telemetry-consent');
  window.location.assign('/');
});
