const collectionOutlines = new Map([
  ['Paleontology', 'M7.8 3C3.9 3 2 6 2 9.3c0 3 1.8 4.8 4.7 4.8H9l1.5 2.6 1.5-2.6h2l1.3 2.3 1.2-2.3h1.6l1.2 1.9 1.1-2H22v-3.1C18.5 6.8 13.6 3 7.8 3Z M6 8.4a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M16 10h1 M5 16l4 4h8l3-2'],
  ['Paleobotany', 'M4 22 19 3 M7 18Q0 14 4 10l4 6 M10 14Q4 9 9 6l2 6 M14 9Q10 3 16 2l-1 5 M7 18Q13 23 16 18l-7-2 M10 14Q18 18 20 12h-8 M14 9q7 2 8-4l-6 2'],
  ['Mollusks', 'M9 19C6 16 2 12 2 9a4 4 0 0 1 3-4q1-3 5-2 2-2 4 0 4-1 5 2a4 4 0 0 1 3 4c0 3-4 7-7 10l1 2H8l1-2Z M5 6l5 11 M19 6l-5 11 M12 5v12'],
  ['Botany', 'M12 16v6 M12 21Q5 21 4 16q6 0 8 5 M12 21q7 0 8-5-6 0-8 5 M12 6C8-2 3 4 7 8c-7 0-5 8 1 5 0 6 8 6 8 0 6 3 8-5 1-5 4-4-1-10-5-2Z M10 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
  ['Mammals', 'M12 10c-2.4 0-3 2.3-5.1 4.2-3.5 3-1.7 7.1 1.8 6.4 2.6-.6 4-.6 6.6 0 3.5.7 5.3-3.4 1.8-6.4C15 12.3 14.4 10 12 10Z M6.2 5.4a2.1 3 0 1 0 4.2 0 2.1 3 0 1 0-4.2 0 M13.6 5.4a2.1 3 0 1 0 4.2 0 2.1 3 0 1 0-4.2 0 M1.5 10.3a1.9 2.6 -20 1 0 3.6-1.2 1.9 2.6 -20 1 0-3.6 1.2 M18.9 9.1a1.9 2.6 20 1 0 3.6 1.2 1.9 2.6 20 1 0-3.6-1.2'],
  ['Birds', 'M2 20l6-6c.8-.8 1.4-2 1.7-3.2l.7-2.8a4.7 4.7 0 0 1 8.7-.9L22 9l-2.8 1.2c-.7 4.4-4.6 7.8-9.2 7.8H7l-5 2z M11 14.5c1.7 0 3.3-.9 4.4-2.3 M16.4 7.8h.1'],
  ['Herps', 'M3 14c.3-4.4 3.4-8 7.8-8 4.3 0 7.2 3.1 7.7 7l1.1-2.4c.7-1.5 3.4-1.4 3.4.5 0 2.3-1.9 4-4.9 4.1H4l-2.7-2.1L3 14z M5.8 15.4l-1 3.2h2.6l1.3-3.1m5.4 0 1.2 3.1H18l-1-3.2 M8 7.1l1.1 3.6 4 .5 2-3 M9.1 10.7l-2.5 3m6.5-2.5 2 2.4'],
]);

function collectionIcon(name) {
  const outline = collectionOutlines.get(name);
  if (!outline) return null;
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  for (const [attribute, value] of Object.entries({
    width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  })) icon.setAttribute(attribute, value);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', outline);
  icon.append(path);
  return icon;
}

// The active disclosure opens below all rows of collection buttons.
export function createCollectionControls(container) {
  const strip = container.querySelector('.collection-strip');
  const menus = new Map();
  let openMenu, hoverTimer, pinned = false;

  function positionMenu() {
    if (!openMenu) return;
    const left = openMenu.chip.getBoundingClientRect().left - container.getBoundingClientRect().left;
    openMenu.panel.style.left = Math.max(0, Math.min(left, container.clientWidth - openMenu.panel.offsetWidth)) + 'px';
    const toolsTop = document.querySelector('.map-tools').getBoundingClientRect().top;
    const room = toolsTop - openMenu.panel.getBoundingClientRect().top - 10;
    openMenu.panel.style.setProperty('--menu-room', Math.max(44, room) + 'px');
  }

  function close(restoreFocus = false) {
    clearTimeout(hoverTimer);
    if (!openMenu) return;
    const { chip, panel } = openMenu;
    openMenu = undefined;
    pinned = false;
    chip.setAttribute('aria-expanded', 'false');
    panel.hidden = true;
    if (restoreFocus) chip.focus({ preventScroll: true });
  }

  function open(menu, pin = false) {
    clearTimeout(hoverTimer);
    if (openMenu !== menu) close();
    openMenu = menu;
    pinned ||= pin;
    menu.chip.setAttribute('aria-expanded', 'true');
    menu.panel.hidden = false;
    positionMenu();
  }

  function createMenu(name) {
    const chip = document.createElement('button');
    chip.className = 'collection-chip';
    chip.type = 'button';
    chip.textContent = name;
    const icon = collectionIcon(name);
    if (icon) chip.prepend(icon);
    chip.setAttribute('aria-expanded', 'false');
    const panel = document.createElement('div');
    panel.className = 'collection-menu';
    panel.dataset.collection = name;
    panel.id = 'collection-menu-' + menus.size;
    panel.hidden = true;
    chip.setAttribute('aria-controls', panel.id);
    const fieldset = document.createElement('fieldset');
    fieldset.setAttribute('aria-label', name + ' collection layers');
    panel.append(fieldset);
    strip.append(chip);
    container.append(panel);
    const menu = { chip, panel, fieldset };
    menus.set(name, menu);

    // Allow the pointer to cross a lower row on its way into an open menu.
    chip.addEventListener('pointerenter', event => {
      if (pinned || event.pointerType !== 'mouse' || !matchMedia('(any-hover: hover)').matches) return;
      if (openMenu && chip.offsetTop > openMenu.chip.offsetTop) {
        hoverTimer = setTimeout(() => open(menu), 250);
      } else open(menu);
    });
    chip.addEventListener('pointerleave', () => clearTimeout(hoverTimer));
    chip.onclick = event => {
      if (openMenu === menu && pinned) return close();
      open(menu, true);
      if (event.detail === 0) (fieldset.querySelector('input') || fieldset.querySelector('button')).focus();
    };
    chip.onkeydown = event => {
      if (event.key !== 'ArrowDown') return;
      event.preventDefault();
      open(menu, true);
      (fieldset.querySelector('input') || fieldset.querySelector('button')).focus();
    };
    return menu;
  }

  container.addEventListener('pointerleave', () => {
    if (!pinned && !openMenu?.panel.contains(document.activeElement)) close();
  });
  function dismissOutside(event) {
    if (!container.contains(event.target)) close();
  }
  document.addEventListener('pointerdown', dismissOutside);
  document.addEventListener('focusin', dismissOutside);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !openMenu) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  new ResizeObserver(positionMenu).observe(strip);
  window.addEventListener('resize', positionMenu);

  return (collection, label) => {
    const { fieldset, chip } = menus.get(collection) || createMenu(collection);
    fieldset.append(label);
    return active => chip.classList.toggle('has-active', active);
  };
}
