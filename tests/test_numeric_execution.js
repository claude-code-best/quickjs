import { assert, assertThrows } from "./assert.js";

// Use the same call site for numbers, coercions and changes to Math.imul.
function product(a, b)
{
    return Math.imul(a, b);
}

function test_words()
{
    // Input, unsigned 32-bit value, signed low word of three times the input.
    for (const [x, u, p] of [
        [-0, 0, 0], [NaN, 0, 0], [Infinity, 0, 0], [-Infinity, 0, 0],
        [0x7fffffff, 0x7fffffff, 0x7ffffffd],
        [0x80000000, 0x80000000, -2147483648],
        [0xffffffff, 0xffffffff, -3],
        [4294967297.75, 1, 3], [-4294967297.75, 0xffffffff, -3],
        [2 ** 63 - 1024, 0xfffffc00, -3072],
        [-(2 ** 63) + 1024, 1024, 3072],
        [2 ** 63, 0, 0], [-(2 ** 63), 0, 0],
        [2 ** 63 + 2048, 2048, 6144],
        [-(2 ** 63) - 2048, 0xfffff800, -6144],
        ["-2.9", 0xfffffffe, -6], [true, 1, 3],
    ]) {
        assert(x >>> 0, u);
        assert(product(x, 3), p);
        assert(product(3, x), p);
        if ((x >>> 0) < 0x80000000)
            assert(u < 0x80000000);
        else
            assert(u >= 0x80000000);
    }
    assert(product(0xffffffff, 0xffffffff), 1);
    assert((product(0x7fffffff, 1) + 2) >>> 0, 0x80000001);
    assert(0xffffffff >>> 33.5, 0x7fffffff);
    assert(-1 >>> -1, 1);
    assert(Math.imul(), 0);
    assert(Math.imul(42), 0);
    assert(Math.imul(6, 7, Symbol()), 42);
    assert(Math.imul.call(null, 6, 7), 42);
    assertThrows(TypeError, () => new Math.imul(6, 7));
}

function test_add_word()
{
    function unsigned(a, b) { return (a + b) >>> 0; }
    function signed(a, b) { return (a + b) | 0; }
    const values = [-2147483648, -1, 0, 1, 2147483647, 4294967295, 0.5, "2", NaN];
    for (const a of values) {
        for (const b of values) {
            const sum = a + b;
            assert(unsigned(a, b), sum >>> 0);
            assert(signed(a, b), sum | 0);
        }
    }
    assertThrows(TypeError, () => unsigned(1n, 2n));
    assertThrows(TypeError, () => signed(1n, 2n));
    assertThrows(TypeError, () => unsigned(Symbol(), 1));
    let log = "";
    const a = { valueOf() { log += "a"; return 1; } };
    const b = { valueOf() { log += "b"; return 2; } };
    assert(unsigned(a, b), 3);
    assert(log, "ab");
}

function test_coercion()
{
    let log = "";
    const a = { valueOf() { log += "a"; return -1; } };
    const b = { valueOf() { log += "b"; return 2; } };
    const bad = { valueOf() { log += "!"; throw new RangeError(); } };
    assert(product(a, b), -2);
    assert(a >>> b, 0x3fffffff);
    assertThrows(RangeError, () => product(bad, b));
    assertThrows(RangeError, () => product(a, bad));
    assertThrows(RangeError, () => bad >>> b);
    assert(log, "abab!a!!");
    for (const x of [1n, Symbol()]) {
        assertThrows(TypeError, () => product(x, 1));
        assertThrows(TypeError, () => product(1, x));
        assertThrows(TypeError, () => x >>> 0);
        assertThrows(TypeError, () => 1 >>> x);
    }
    assertThrows(TypeError, () => 1n >>> 0n);
}

function test_dispatch()
{
    const desc = Object.getOwnPropertyDescriptor(Math, "imul");
    try {
        Math.imul = Math.pow;
        assert(product(2, 3), 8);
        Math.imul = function(a, b) { return this === Math ? a + b : 0; };
        assert(product(2, 3), 5);
        let reads = 0;
        const proxy = new Proxy(desc.value, {
            apply(fn, receiver, args) {
                assert(receiver === Math);
                return fn(...args) + 1;
            }
        });
        Object.defineProperty(Math, "imul", {
            get() { reads++; return reads === 1 ? proxy : desc.value; }
        });
        assert(product(2, 3), 7);
        assert(product(2, 3), 6);
        assert(reads, 2);
    } finally {
        Object.defineProperty(Math, "imul", desc);
    }
    assert(product(2, 3), 6);
}

function test_checked_updates()
{
    assertThrows(ReferenceError, () => { x++; let x; });
    assertThrows(ReferenceError, () => { --x; let x; });
    assertThrows(ReferenceError, () => {
        function set() { x = 1; }
        set();
        let x;
    });
    let n = 0x7fffffff;
    n++;
    assert(n, 0x80000000);
    --n;
    assert(n, 0x7fffffff);
    let big = 0n;
    ++big;
    assert(big, 1n);
    big--;
    assert(big, 0n);
    let obj = { valueOf() { obj = 99; return 2; } };
    obj++;
    assert(obj, 3);
    let bad = Symbol();
    assertThrows(TypeError, () => { bad--; });
    assert(typeof bad, "symbol");
    assert(n++, 0x7fffffff);
    assert(--n, 0x7fffffff);
}

test_add_word();
test_checked_updates();
test_words();
test_coercion();
test_dispatch();
