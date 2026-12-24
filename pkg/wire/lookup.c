// Name lookups that can be given up on, and the event that wakes a waiting request.
//
// getaddrinfo cannot be interrupted and may block for longer than a request is allowed to take. Each
// lookup therefore runs on its own thread. Whoever finishes last, the thread or the request, frees it.
#define _GNU_SOURCE
#include <errno.h>
#include <netdb.h>
#include <netinet/in.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/eventfd.h>
#include <unistd.h>

// An event that stays raised. Returns -1 when the process is out of descriptors.
int32_t vwire_event_new(void) { return eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK); }

void vwire_event_raise(int32_t fd) { (void)!eventfd_write(fd, 1); }

struct lookup {
  atomic_int owners;
  int done;  // raised once the answer is there
  // Set after `code`, `system_error` and `result`, and read before them. The event alone goes through the
  // kernel, and C promises nothing about the order of memory there.
  atomic_bool ready;
  int code;
  int system_error;
  struct addrinfo *result;
  char host[];
};

static struct lookup *lookup_of(uint64_t raw) { return (struct lookup *)(uintptr_t)raw; }

static void release(struct lookup *l) {
  if (atomic_fetch_sub(&l->owners, 1) != 1) return;
  if (l->result) freeaddrinfo(l->result);
  close(l->done);
  free(l);
}

static void *run(void *arg) {
  struct lookup *l = arg;
  struct addrinfo hints = {.ai_socktype = SOCK_STREAM};
  l->code = getaddrinfo(l->host, NULL, &hints, &l->result);
  l->system_error = errno;
  atomic_store_explicit(&l->ready, true, memory_order_release);
  vwire_event_raise(l->done);
  release(l);
  return NULL;
}

// Starts looking up `host`. Returns 0 when there is no memory, descriptor or thread for it.
uint64_t vwire_lookup_start(const uint8_t *host, size_t len) {
  if (memchr(host, 0, len)) return 0;
  struct lookup *l = calloc(1, sizeof *l + len + 1);
  if (!l) return 0;
  memcpy(l->host, host, len);
  atomic_init(&l->owners, 2);
  atomic_init(&l->ready, false);
  l->done = vwire_event_new();
  pthread_attr_t attr;
  pthread_t thread;
  bool started = false;
  if (l->done >= 0 && pthread_attr_init(&attr) == 0) {
    pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
    started = pthread_create(&thread, &attr, run, l) == 0;
    pthread_attr_destroy(&attr);
  }
  if (!started) {
    if (l->done >= 0) close(l->done);
    free(l);
    return 0;
  }
  return (uint64_t)(uintptr_t)l;
}

// The event that is raised when the answer is there. The lookup owns it.
int32_t vwire_lookup_event(uint64_t raw) { return lookup_of(raw)->done; }

// Writes the addresses as 17-byte records: 4 or 6, then the address, padded. Returns how many there are,
// or -1 when the lookup failed. Before the event there are none.
int32_t vwire_lookup_addresses(uint64_t raw, uint8_t *out, size_t room) {
  struct lookup *l = lookup_of(raw);
  if (!atomic_load_explicit(&l->ready, memory_order_acquire)) return 0;
  if (l->code != 0) return -1;
  int32_t n = 0;
  for (struct addrinfo *a = l->result; a; a = a->ai_next) {
    if (a->ai_family != AF_INET && a->ai_family != AF_INET6) continue;
    if (((size_t)n + 1) * 17 <= room) {
      uint8_t *record = out + (size_t)n * 17;
      memset(record, 0, 17);
      if (a->ai_family == AF_INET) {
        record[0] = 4;
        memcpy(record + 1, &((struct sockaddr_in *)a->ai_addr)->sin_addr, 4);
      } else {
        record[0] = 6;
        memcpy(record + 1, &((struct sockaddr_in6 *)a->ai_addr)->sin6_addr, 16);
      }
    }
    n++;
  }
  return n;
}

// Why the lookup failed. Call it only after vwire_lookup_addresses returned -1.
size_t vwire_lookup_error(uint64_t raw, uint8_t *out, size_t room) {
  struct lookup *l = lookup_of(raw);
  char system[128];
  const char *text = l->code == EAI_SYSTEM ? strerror_r(l->system_error, system, sizeof system) : gai_strerror(l->code);
  size_t n = strlen(text);
  if (n > room) n = room;
  if (n) memcpy(out, text, n);
  return n;
}

// Gives up the caller's side. The thread may still be running.
void vwire_lookup_end(uint64_t raw) { release(lookup_of(raw)); }
