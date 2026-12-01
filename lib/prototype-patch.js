/**
 * Reversible overrides of prototype members, accessors included.
 *
 * The Shell's InjectionManager (extensions/extension.js) reads the
 * original through `prototype[name]`, which runs a getter instead of
 * returning it, so it cannot replace an accessor. PrototypePatches works
 * on property descriptors: it keeps each member's own descriptor, or its
 * absence, and restoreAll() puts back exactly that.
 *
 * No gi:// import: the node unit tests use it on plain classes.
 */
export class PrototypePatches {
    constructor() {
        // [prototype, name, own descriptor or undefined], in patch order.
        this._saved = [];
    }

    /** Whether any override is in place. */
    get active() {
        return this._saved.length > 0;
    }

    /**
     * Replace member `name` of `proto` by the descriptor that
     * `make(original)` returns, `original` being the member's own
     * descriptor. Throws, and changes nothing, when `proto` has no own
     * member `name`: overriding a member the prototype does not define
     * would patch the wrong class.
     */
    override(proto, name, make) {
        const original = proto
            ? Object.getOwnPropertyDescriptor(proto, name) : undefined;
        if (!original)
            throw new Error(`no own member ${String(name)} to override`);
        const next = make(original);
        // A data member stays writable, as a class method is.
        const base = {configurable: true, enumerable: original.enumerable};
        if ('value' in next) base.writable = true;
        Object.defineProperty(proto, name, {...base, ...next});
        this._saved.push([proto, name, original]);
    }

    /** Put back every overridden member, the last override first. */
    restoreAll() {
        while (this._saved.length) {
            const [proto, name, original] = this._saved.pop();
            Object.defineProperty(proto, name, original);
        }
    }
}
