// Applies the theme chosen on the Account page (Light or Dark) before the
// page draws, so there's no flash of the wrong colours. With no choice, the
// page follows the device's light or dark setting. Remembered per device.
(function () {
  try {
    const t = localStorage.getItem('theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (e) { /* storage unavailable: follow the device */ }
})();
