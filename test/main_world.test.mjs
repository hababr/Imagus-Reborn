import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const plain = value => JSON.parse(JSON.stringify(value));

function createBridgeEnvironments(mainVars = {}) {
    const attrs = new Map();
    const listeners = new Map();

    const documentElement = {
        getAttribute: name => (attrs.has(name) ? attrs.get(name) : null),
        setAttribute: (name, value) => attrs.set(name, String(value)),
        removeAttribute: name => attrs.delete(name),
    };

    const sharedDocument = {
        documentElement,
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        dispatchEvent(event) {
            for (const fn of listeners.get(event.type) ?? []) {
                fn(event);
            }
            return true;
        },
    };

    const mainWindow = { ...mainVars };
    const mainContext = vm.createContext({
        window: mainWindow,
        document: sharedDocument,
    });
    const mainCode = fs.readFileSync(new URL("../src/content/main_world.js", import.meta.url), "utf8");
    vm.runInContext(mainCode, mainContext, { filename: "src/content/main_world.js" });

    const userWindow = {};
    const userContext = vm.createContext({
        window: userWindow,
        document: sharedDocument,
        Event,
        navigator: { userAgent: "Chrome" },
        location: { protocol: "https:" },
        chrome: { runtime: {} },
    });
    const appCode = fs.readFileSync(new URL("../src/common/app.js", import.meta.url), "utf8");
    vm.runInContext(appCode, userContext, { filename: "src/common/app.js" });

    return {
        attrs,
        mainWindow,
        mainContext,
        mainCode,
        getMainWorldVar: userContext.getMainWorldVar,
    };
}

test("reads top-level and nested variables from MAIN world window", () => {
    const { getMainWorldVar, attrs } = createBridgeEnvironments({
        strVal: "hello",
        numVal: 42,
        boolVal: false,
        nullVal: null,
        nested: { deep: { items: [{ id: 1 }, { id: 2 }], "a.b.c": 10 } },
        "dotted.key": { "inner.key": "direct" },
    });

    assert.equal(getMainWorldVar("strVal"), "hello");
    assert.equal(getMainWorldVar("numVal"), 42);
    assert.equal(getMainWorldVar("boolVal"), false);
    assert.equal(getMainWorldVar("nullVal"), null);
    assert.deepEqual(plain(getMainWorldVar("nested.deep.items.1")), { id: 2 });
    assert.deepEqual(plain(getMainWorldVar("dotted.key")), { "inner.key": "direct" });
    assert.equal(getMainWorldVar(["nested", "deep", "a.b.c"]), 10);
    assert.equal(getMainWorldVar(["nested", "deep", "items", 1, "id"]), 2);
    assert.equal(getMainWorldVar(["dotted.key", "inner.key"]), "direct");
    assert.equal(attrs.size, 0);
});

test("returns undefined for missing, invalid, or unserializable targets", () => {
    const throwingObj = {};
    Object.defineProperty(throwingObj, "boom", {
        enumerable: true,
        get() {
            throw new Error("denied");
        },
    });

    const { getMainWorldVar, attrs } = createBridgeEnvironments({
        fn: () => 123,
        throwingObj,
    });

    assert.equal(getMainWorldVar("doesNotExist"), undefined);
    assert.equal(getMainWorldVar("doesNotExist.child"), undefined);
    assert.equal(getMainWorldVar("fn"), undefined);
    assert.equal(getMainWorldVar("throwingObj"), undefined);
    assert.equal(getMainWorldVar(""), undefined);
    assert.equal(getMainWorldVar([]), undefined);
    assert.equal(getMainWorldVar([null]), undefined);
    assert.equal(getMainWorldVar(null), undefined);
    assert.equal(attrs.size, 0);
});

test("handles circular references, shared DAG objects, and BigInt", () => {
    const shared = { tag: "ok" };
    const cyclic = { name: "root", a: shared, b: shared, big: 9007199254740993n };
    cyclic.self = cyclic;

    const { getMainWorldVar } = createBridgeEnvironments({ cyclic });
    assert.deepEqual(plain(getMainWorldVar("cyclic")), {
        name: "root",
        a: { tag: "ok" },
        b: { tag: "ok" },
        big: "9007199254740993",
    });
});

test("duplicate injection of main_world.js does not register duplicate listeners", () => {
    let getterCalls = 0;
    const { getMainWorldVar, mainWindow, mainContext, mainCode } = createBridgeEnvironments();
    Object.defineProperty(mainWindow, "counter", {
        enumerable: true,
        get() {
            getterCalls += 1;
            return getterCalls;
        },
    });

    vm.runInContext(mainCode, mainContext, { filename: "src/content/main_world.js" });
    assert.equal(getMainWorldVar("counter"), 1);
    assert.equal(getterCalls, 1);
});
