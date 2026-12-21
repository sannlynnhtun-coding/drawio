const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'src/main/webapp/js/diagramly/Menus.js'), 'utf8');
const bundle = fs.readFileSync(path.join(root, 'src/main/webapp/js/app.min.js'), 'utf8');
const sourceStart = source.indexOf('(function(editorUi)');
const sourceEnd = source.indexOf('})(editorUi);', sourceStart) + '})(editorUi);'.length;
const bundleStart = bundle.indexOf('/* Fullscreen state and Escape exit. */');
const bundleEnd = bundle.indexOf('m=b.actions.put("lightMode"', bundleStart);
assert.ok(sourceStart >= 0 && sourceEnd > sourceStart);
assert.ok(bundleStart >= 0 && bundleEnd > bundleStart);

function setup(code, inline = false) {
    const listeners = new Map();
    const classes = () => ({
        values: new Set(),
        toggle(name, active) { active ? this.values.add(name) : this.values.delete(name); },
    });
    const doc = {
        fullscreenElement: null,
        fullscreenEnabled: true,
        documentElement: {classList: classes()},
        addEventListener(name, fn, capture = false) {
            listeners.set(name, {fn, capture});
        },
        removeEventListener(name, fn, capture = false) {
            assert.deepEqual(listeners.get(name), {fn, capture});
            listeners.delete(name);
        },
    };
    function emit(name, evt = {}) { listeners.get(name)?.fn(evt); return evt; }
    const ui = {
        container: {classList: classes()},
        editor: {graph: {container: {classList: classes()}}},
        destroyFunctions: [],
        errors: [],
        handled: false,
        fullscreenMode: false,
        compactExits: 0,
        handleError(error) { this.errors.push(error); },
        isEscapeHandled() { return this.handled; },
        setInlineFullscreen(active) { Editor.inlineFullscreen = active; },
    };
    ui.fullscreenElement = {click() { ui.compactExits++; ui.fullscreenMode = false; }};
    let action;
    ui.actions = {addAction(name, funct) {
        assert.equal(name, 'fullscreen');
        return action = {funct, fireEvent() {}, setToggleAction() {},
            setSelectedCallback(fn) { this.isSelected = fn; }};
    }};
    doc.body = {requestFullscreen() {
        doc.fullscreenElement = doc.body;
        emit('fullscreenchange');
        return Promise.resolve();
    }};
    doc.exitFullscreen = () => {
        doc.fullscreenElement = null;
        emit('fullscreenchange');
        return Promise.resolve();
    };
    const Editor = {inlineFullscreen: false};
    const win = {}; win.top = win;
    vm.runInNewContext(code, {
        editorUi: ui, b: ui, document: doc, window: win, Editor,
        urlParams: {embedInline: inline ? '1' : '0'},
        mxUtils: {isAncestorNode: () => true},
        mxEventObject: function(name) { this.name = name; },
        mxEvent: {
            addListener: (obj, name, fn) => obj.addEventListener(name, fn),
            removeListener: (obj, name, fn) => obj.removeEventListener(name, fn),
            consume: evt => { evt.consumed = true; },
        },
    });
    return {ui, doc, action, emit, listeners, Editor};
}

const flush = () => new Promise(resolve => setImmediate(resolve));
for (const [name, code] of [['source', source.slice(sourceStart, sourceEnd)],
    ['production bundle', bundle.slice(bundleStart, bundleEnd)]]) {
    test(`${name}: menu and Escape exit repeatedly, actual state controls presentation`, async () => {
        const {doc, ui, action, emit} = setup(code);
        for (let i = 0; i < 10; i++) {
            action.funct();
            await flush();
            assert.equal(action.isSelected(), true);
            assert.equal(ui.container.classList.values.has('geFullscreen'), true);
            if (i % 2) action.funct();
            else assert.equal(emit('keydown', {keyCode: 27}).consumed, true);
            await flush();
            assert.equal(doc.fullscreenElement, null);
            assert.equal(action.isSelected(), false);
            assert.equal(doc.documentElement.classList.values.has('geFullscreen'), false);
        }
    });

    test(`${name}: external exit cleans up without another action`, async () => {
        const {doc, ui, action, emit} = setup(code);
        action.funct(); await flush();
        doc.fullscreenElement = null;
        emit('fullscreenchange');
        assert.equal(action.isSelected(), false);
        assert.equal(ui.container.classList.values.has('geFullscreen'), false);
    });

    test(`${name}: pending/rejected requests and synchronous errors stay truthful`, async () => {
        const {doc, ui, action} = setup(code);
        const error = new Error('Fullscreen unavailable');
        let reject;
        doc.body.requestFullscreen = () => new Promise((_, fail) => { reject = fail; });
        action.funct();
        assert.equal(action.isSelected(), false);
        assert.equal(ui.container.classList.values.has('geFullscreen'), false);
        reject(error); await flush();
        assert.deepEqual(ui.errors, [error]);
        doc.body.requestFullscreen = () => { throw error; };
        action.funct();
        assert.equal(ui.errors.length, 2);
        doc.fullscreenElement = doc.body;
        doc.exitFullscreen = () => Promise.reject(error);
        action.funct(); await flush();
        assert.equal(ui.errors.length, 3);
        assert.equal(action.isSelected(), true);
        assert.equal(ui.container.classList.values.has('geFullscreen'), true);
    });

    test(`${name}: compact mode Escape preserves edit/dialog handling and normal keys`, () => {
        const {ui, emit, listeners} = setup(code);
        assert.equal(listeners.get('keydown').capture, true);
        assert.equal(emit('keydown', {keyCode: 27}).consumed, undefined);
        ui.fullscreenMode = true;
        assert.equal(emit('keydown', {keyCode: 65}).consumed, undefined);
        ui.dialog = {};
        assert.equal(emit('keydown', {keyCode: 27}).consumed, undefined);
        ui.dialog = null; ui.handled = true;
        assert.equal(emit('keydown', {keyCode: 27}).consumed, undefined);
        ui.handled = false;
        assert.equal(emit('keydown', {keyCode: 27}).consumed, true);
        assert.equal(ui.compactExits, 1);
        for (const destroy of ui.destroyFunctions) destroy();
        assert.equal(listeners.size, 0);
    });

    test(`${name}: inline embed retains its existing fullscreen interaction`, () => {
        const {action, Editor, doc, emit} = setup(code, true);
        action.funct();
        assert.equal(Editor.inlineFullscreen, true);
        assert.equal(doc.fullscreenElement, null);
        assert.equal(action.isSelected(), true);
        assert.equal(emit('keydown', {keyCode: 27}).consumed, undefined);
        action.funct();
        assert.equal(action.isSelected(), false);
    });
}
