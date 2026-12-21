(function (global) {
  const KEYS = {
    swim: 'swimprogress_swim_v1',
    gym: 'swimprogress_gym_v1',
    meets: 'swimprogress_meets_v1',
  };
  const MEM = { swim: [], gym: [], meets: [] };

  function loadStore(keyName) {
    try {
      const raw = localStorage.getItem(KEYS[keyName]);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          MEM[keyName] = parsed;
          return parsed;
        }
      }
    } catch (_) {}
    return MEM[keyName].slice();
  }

  function saveStore(keyName, list) {
    MEM[keyName] = list.slice();
    try {
      localStorage.setItem(KEYS[keyName], JSON.stringify(list));
    } catch (_) {}
  }

  function addStore(keyName, record) {
    const list = loadStore(keyName);
    const id = Date.now() + Math.floor(Math.random() * 1000);
    const item = Object.assign({}, record, { id });
    list.push(item);
    saveStore(keyName, list);
    return id;
  }

  function deleteStore(keyName, id) {
    const list = loadStore(keyName).filter((x) => x.id !== id);
    saveStore(keyName, list);
  }

  global.SwimDB = {
    loadStore,
    saveStore,
    addStore,
    deleteStore,
  };
})(window);