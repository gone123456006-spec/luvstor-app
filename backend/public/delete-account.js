(function () {
  var form = document.getElementById('delete-form');
  var btn = document.getElementById('submit-btn');
  var status = document.getElementById('status');
  if (!form || !btn || !status) return;

  function show(msg, ok) {
    status.textContent = msg;
    status.className = ok ? 'ok' : 'err';
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var email = String(document.getElementById('email').value || '').trim();
    var publicId = String(document.getElementById('publicId').value || '').trim();
    var reason = String(document.getElementById('reason').value || '').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      show('Please enter a valid account email address.', false);
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Submitting…';
    status.className = '';
    status.textContent = '';

    fetch('/api/public/account-deletion-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email: email, publicId: publicId, reason: reason }),
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) {
            throw new Error(data.error || 'Could not submit request. Please try again.');
          }
          return data;
        });
      })
      .then(function (data) {
        var ref = data.referenceId ? ' Reference ID: ' + data.referenceId + '.' : '';
        show((data.message || 'Your deletion request has been logged.') + ref, true);
        form.reset();
      })
      .catch(function (err) {
        show(err && err.message ? err.message : 'Network error. Please email support@luvstor.com.', false);
      })
      .finally(function () {
        btn.disabled = false;
        btn.textContent = 'Submit deletion request';
      });
  });
})();
