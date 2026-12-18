## Signal-to-noise ratio

The microphone records audio at a sampling rate of 16 kHz.

The power of a discrete signal is given by

$$
P=\frac{1}{N}\sum_{n=0}^{N-1}|x_n|^2
$$

1. Use `power()` to compute the **average power** of the input signal $x[n]$.
2. The **time complexity** of `fft()` is $O(n\log n)$, where $n$ is the number of samples.
3. Do **not** call `release()` before `sync()` has completed.

| Method | Complexity |
| ---- | ---- |
| Direct | $O(N^2)$ |
| FFT | $O(N\log N)$ |

~~~cpp
float power = 0.0f;
for (int i = 0; i < n; ++i) power += x[i] * x[i];
power /= n;
~~~

> The microphone's frequency response depends on the shape of the enclosure.
