def secret_mix(x: int, y: int) -> int:
    acc: int = 4919
    for i in range(6):
        if (i & 1) == 0:
            acc = (acc + x * 3) ^ (y + i)
        else:
            acc = (acc - y) + (x << 1)
    return acc

def verify_token(token: int) -> bool:
    h: int = secret_mix(token, 42)
    return (h % 1337) == 7