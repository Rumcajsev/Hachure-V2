/* The shared geometry scripts attach to window.MM in the editor. */
self.window = self;
importScripts('util.js', 'hex.js', 'styles.js', 'kinds.js', 'geo.js', 'coast.js', 'areas.js');
self.onmessage = ({ data: doc }) => {
  try {
    const info = self.MM.Areas.generate(doc);
    self.postMessage({ areas: doc.areas, info });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
