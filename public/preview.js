const sample = document.querySelector('.sample');
if (sample) {
  const field = (name) => document.querySelector(`[name="${name}"]`)?.value.trim() ?? '';
  const draw = () => {
    for (const el of sample.querySelectorAll('[data-show]')) el.textContent = field(el.dataset.show);
    for (const el of sample.querySelectorAll('[data-button]')) {
      el.lastElementChild.textContent = field(`${el.dataset.button}Label`);
      el.hidden = !el.lastElementChild.textContent;
      el.dataset.tone = field(`${el.dataset.button}Style`);
    }
    for (const el of sample.querySelectorAll('[data-if]')) el.hidden = !document.querySelector(`[name="${el.dataset.if}"]`)?.checked;
    sample.querySelector('[data-text]').dataset.text = field('textStyle');
    const banner = sample.querySelector('[data-banner]'), url = field('bannerUrl');
    if (/^https:\/\/\S+\.\S+/.test(url)) { if (banner.src !== url) banner.src = url; banner.hidden = false; } else banner.hidden = true;
    const color = field('color') || field('palette').split('\n')[0].trim();
    if (/^#[0-9a-f]{6}$/i.test(color)) sample.style.setProperty('--tone', color); else sample.style.removeProperty('--tone');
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
// Couleur : le sélecteur remplit le champ texte, et inversement.
const picker = document.querySelector('[data-color]');
if (picker) {
  const text = document.querySelector('[name="color"]');
  picker.addEventListener('input', () => { text.value = picker.value; text.dispatchEvent(new Event('input', { bubbles: true })); });
  text.addEventListener('input', () => { if (/^#[0-9a-f]{6}$/i.test(text.value)) picker.value = text.value; });
}
const plain = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const narrow = (input, items) => input.addEventListener('input', () => {
  for (const item of items) item.hidden = !plain(item.textContent).includes(plain(input.value.trim()));
});
for (const input of document.querySelectorAll('[data-search]')) narrow(input, document.querySelectorAll(input.dataset.search));
for (const input of document.querySelectorAll('[data-search-in]')) narrow(input, input.closest('fieldset').querySelectorAll('label'));
for (const select of document.querySelectorAll('[data-go]')) select.addEventListener('change', () => select.form.requestSubmit());
for (const form of document.querySelectorAll('[data-watch]')) {
  const note = form.querySelector('[data-dirty]');
  const warn = (event) => event.preventDefault();
  form.addEventListener('input', (event) => {
    if (event.target.matches('[data-search-in]') || !note.hidden) return;
    note.hidden = false;
    form.classList.add('dirty');
    addEventListener('beforeunload', warn);
  });
  form.addEventListener('submit', () => removeEventListener('beforeunload', warn));
}
