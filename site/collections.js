// A disclosure per collection. The strip can scroll independently of the open panel.
export function createCollectionControls(container) {
  const strip = container.querySelector('.collection-strip');
  const menus = new Map();
  let openMenu, pinned = false;

  function positionMenu() {
    if (!openMenu) return;
    const left = openMenu.chip.getBoundingClientRect().left - container.getBoundingClientRect().left;
    openMenu.panel.style.left = Math.max(0, Math.min(left, container.clientWidth - openMenu.panel.offsetWidth)) + 'px';
    const toolsTop = document.querySelector('.map-tools').getBoundingClientRect().top;
    const room = toolsTop - openMenu.panel.getBoundingClientRect().top - 10;
    openMenu.panel.style.setProperty('--menu-room', Math.max(44, room) + 'px');
  }

  function close(restoreFocus = false) {
    if (!openMenu) return;
    const { chip, panel } = openMenu;
    openMenu = undefined;
    pinned = false;
    chip.setAttribute('aria-expanded', 'false');
    panel.hidden = true;
    if (restoreFocus) chip.focus({ preventScroll: true });
  }

  function open(menu, pin = false) {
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
    chip.setAttribute('aria-expanded', 'false');
    const panel = document.createElement('div');
    panel.className = 'collection-menu';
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

    chip.addEventListener('pointerenter', event => {
      if (event.pointerType === 'mouse' && matchMedia('(any-hover: hover)').matches) open(menu);
    });
    chip.onclick = event => {
      if (openMenu === menu && pinned) return close();
      open(menu, true);
      if (event.detail === 0) fieldset.querySelector('input').focus();
    };
    chip.onkeydown = event => {
      if (event.key !== 'ArrowDown') return;
      event.preventDefault();
      open(menu, true);
      fieldset.querySelector('input').focus();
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
  strip.addEventListener('scroll', positionMenu);
  window.addEventListener('resize', positionMenu);

  return (collection, label) => {
    const { fieldset, chip } = menus.get(collection) || createMenu(collection);
    fieldset.append(label);
    const indicateSelection = () => chip.classList.toggle('has-active', Boolean(fieldset.querySelector(':checked')));
    label.addEventListener('change', indicateSelection);
    indicateSelection();
  };
}
