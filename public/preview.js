const sample = document.querySelector('.sample');
if (sample) {
  const field = (name) => document.querySelector(`[name="${name}"]`)?.value.trim() ?? '';
  const draw = () => {
    for (const el of sample.querySelectorAll('[data-show]')) el.textContent = field(el.dataset.show);
    for (const el of sample.querySelectorAll('[data-button]')) {
      el.textContent = field(`${el.dataset.button}Label`);
      el.hidden = !el.textContent;
      el.dataset.tone = field(`${el.dataset.button}Style`);
    }
    const color = field('color');
    if (/^#[0-9a-f]{6}$/i.test(color)) sample.style.setProperty('--tint', color); else sample.style.removeProperty('--tint');
  };
  document.addEventListener('input', draw);
  draw();
}
for (const input of document.querySelectorAll('[data-image]')) input.addEventListener('change', () => {
  const hidden = input.form.elements[input.dataset.image];
  const file = input.files[0];
  hidden.value = '';
  input.setCustomValidity(file && file.size > 7_000_000 ? '7 Mo maximum' : '');
  if (!file || !input.reportValidity()) return;
  const reader = new FileReader();
  reader.onload = () => { hidden.value = reader.result; };
  reader.readAsDataURL(file);
});
