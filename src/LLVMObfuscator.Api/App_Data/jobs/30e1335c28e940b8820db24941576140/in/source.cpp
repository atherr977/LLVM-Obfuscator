struct Cipher {
    int seed;
    int step(int v) const {
        int r = v ^ seed;
        for (int i = 0; i < 4; ++i) {
            r = (r * 5 + 17) ^ (r >> 1);
        }
        return r;
    }
};

int transform(int x) {
    Cipher c{0x1337};
    return x > 0 ? c.step(x) : -c.step(-x);
}