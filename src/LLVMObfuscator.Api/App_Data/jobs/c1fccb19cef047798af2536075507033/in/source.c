int mix_key(int x, int y) {
    int acc = 4919;
    for (int i = 0; i < 6; i++) {
        if ((i & 1) == 0) {
            acc = (acc + x * 3) ^ (y + i);
        } else {
            acc = (acc - y) + (x << 1);
        }
    }
    return acc;
}

int check_license(int code) {
    int h = mix_key(code, 42);
    return (h % 1337) == 7 ? 1 : 0;
}

int main(void) {
    return check_license(99);
}