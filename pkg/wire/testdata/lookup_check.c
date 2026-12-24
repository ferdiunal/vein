// TEST ONLY. Checks lookup.c with a name server that answers when it is told to. Prints what went wrong.
#define _GNU_SOURCE
#include <netdb.h>
static int slow_getaddrinfo(const char *, const char *, const struct addrinfo *, struct addrinfo **);
#define getaddrinfo slow_getaddrinfo
#include "../lookup.c"
#undef getaddrinfo
#include <poll.h>
#include <stdatomic.h>
#include <stdio.h>

static atomic_int asked, running, most, answers;

// Answers one lookup for each permit in `answers`. "refused" fails at once.
static int slow_getaddrinfo(const char *host, const char *port, const struct addrinfo *hints, struct addrinfo **out) {
  asked++;
  int now = ++running, seen = most;
  while (now > seen && !atomic_compare_exchange_weak(&most, &seen, now)) {}
  int left = answers;
  while (left <= 0 || !atomic_compare_exchange_weak(&answers, &left, left - 1)) {
    if (left <= 0) usleep(200);
    left = answers;
  }
  running--;
  if (strcmp(host, "refused") == 0) return EAI_NONAME;
  return getaddrinfo("127.0.0.1", port, hints, out);
}

static int failures;
static void check(bool ok, const char *what) { if (!ok) { printf("%s\n", what); failures++; } }
static uint64_t start(const char *host) { return vwire_lookup_start((const uint8_t *)host, strlen(host)); }
static bool answered(uint64_t l, int ms) { return poll(&(struct pollfd){vwire_lookup_event(l), POLLIN, 0}, 1, ms) == 1; }
static bool settles(atomic_int *n, int want) { for (int i = 0; i < 4000 && *n != want; i++) usleep(500); return *n == want; }
static int threads_now(void) { pthread_mutex_lock(&lock); int n = threads; pthread_mutex_unlock(&lock); return n; }

int main(void) {
  uint8_t out[17 * 4];
  uint64_t a = start("one"), b = start("one"), c = start("refused");
  check(a == b && a != c && settles(&asked, 2), "two requests for one name are one lookup");
  check(vwire_lookup_addresses(a, out, sizeof out) == 0 && !answered(a, 20), "there is no answer yet");
  vwire_lookup_end(a);
  answers = 2;
  check(answered(b, 2000) && vwire_lookup_addresses(b, out, sizeof out) == 1 && out[0] == 4 && out[1] == 127, "the other one gets the answer");
  check(answered(c, 2000) && vwire_lookup_addresses(c, out, sizeof out) == -1 && vwire_lookup_error(c, out, sizeof out) > 0, "a failure is told");
  vwire_lookup_end(b);
  vwire_lookup_end(c);

  // Nobody answers, and the requests give up and come back.
  settles(&running, 0);
  asked = 0;
  for (int round = 0; round < 3; round++) {
    uint64_t all[300];
    char name[16];
    for (int i = 0; i < 300; i++) { snprintf(name, sizeof name, "host%d", i); all[i] = start(name); check(all[i] != 0, "a place in the line"); }
    check(settles(&running, MAX_THREADS), "all threads are busy");
    for (int i = 0; i < 300; i++) vwire_lookup_end(all[i]);
  }
  check(asked == MAX_THREADS, "only as many lookups as threads were started, and those are shared by later rounds");
  uint64_t late = start("late");
  answers = MAX_THREADS + 1;
  check(answered(late, 4000), "one that waits in line gets its turn");
  vwire_lookup_end(late);
  check(most == MAX_THREADS, "there are never more threads than allowed");
  for (int i = 0; i < 4000 && threads_now() > 0; i++) usleep(500);
  check(threads_now() == 0 && open_lookups == NULL && asked == MAX_THREADS + 1, "nothing is left over");
  return failures > 0;
}
