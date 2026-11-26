// Generic form handler: <form data-endpoint="/api/contact"> posts JSON to the API
// and shows .form-ok / .form-err inside the same .panel.
(function(){
  document.querySelectorAll('form[data-endpoint]').forEach(function(form){
    form.addEventListener('submit', function(e){
      e.preventDefault();
      var panel = form.closest('.panel');
      var ok = panel && panel.querySelector('.form-ok');
      var err = panel && panel.querySelector('.form-err');
      if (ok) ok.style.display = 'none';
      if (err) { err.style.display = 'none'; err.textContent = ''; }
      fetch(form.dataset.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(form)))
      }).then(function(r){
        return r.json().then(function(body){ return { status: r.status, body: body }; });
      }).then(function(res){
        if (res.status >= 400) {
          var msgs = (res.body && res.body.errors) || ['Something went wrong. Please try again.'];
          if (err) { err.textContent = msgs.join('. ') + '.'; err.style.display = 'block'; }
          return;
        }
        if (ok) ok.style.display = 'block';
        form.reset();
      }).catch(function(){
        if (err) { err.textContent = 'Network error. Please try again.'; err.style.display = 'block'; }
      });
    });
  });
})();
