// The picture tools for titles and shapes, for the menus, the search and the shortcuts window.
import { defineActions } from './pro-actions';
import { setTool, askTyping } from './pro-graphics-tool';

const menu = ['Graphics', 'Tools'];

defineActions([
  {
    id: 'app.graphics.type',
    label: 'Type tool',
    menu,
    key: 'T',
    run: () => setTool('type'),
  },
  {
    id: 'app.graphics.typeVertical',
    label: 'Vertical type tool',
    menu,
    run: () => setTool('type-vertical'),
  },
  {
    id: 'app.graphics.rectangle',
    label: 'Rectangle tool',
    menu,
    run: () => setTool('rectangle'),
  },
  {
    id: 'app.graphics.ellipse',
    label: 'Ellipse tool',
    menu,
    run: () => setTool('ellipse'),
  },
  {
    id: 'app.graphics.pen',
    label: 'Pen tool',
    menu,
    key: 'P',
    run: () => setTool('path'),
  },
  {
    id: 'app.masks.object',
    label: 'Object mask tool',
    menu,
    run: () => setTool('mask-object'),
  },
  {
    id: 'app.graphics.typeHere',
    label: 'Type in the chosen text',
    menu: ['Graphics'],
    run: askTyping,
  },
]);
