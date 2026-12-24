// Name lookups that can be given up on, and the event that wakes a waiting request.
//
// getaddrinfo cannot be interrupted and may block for longer than a request is allowed to take, so it runs on
// threads of its own. A lookup that nobody waits for any more still keeps its thread until the system answers.
// With a name server that does not answer, every request would leave one behind. So requests for the same
// name share one lookup, and at most MAX_WANTED run for somebody. The next ones wait in line. Those that nobody
// waits for do not count, so that slow names cannot hold up the others, until there are MAX_THREADS in all.
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include <errno.h>
#include <netdb.h>
#include <netinet/in.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/eventfd.h>
#include <unistd.h>

// Chrome runs 64 at once.
enum { MAX_WANTED = 64, MAX_THREADS = 256 };

// An event that stays raised. Returns -1 when the process is out of descriptors.
int32_t vwire_event_new(void) { return eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK); }

void vwire_event_raise(int32_t fd) { (void)!eventfd_write(fd, 1); }

struct lookup {
  struct lookup *next;  // in `open_lookups`
  enum { WAITING, RUNNING, DONE } state;
  int users;  // how many requests hold it
  int done;   // the event that is raised once the answer is there
  int code;
  int system_error;
  struct addrinfo *result;
  char host[];
};

// Guards the list, the numbers of threads, and `next`, `state` and `users` of every lookup. The answer in a
// lookup does not change once its state is DONE.
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
// Those without an answer, the oldest first.
static struct lookup *open_lookups;
static int threads;
// How many of them work for nobody.
static int abandoned;

static struct lookup *lookup_of(uint64_t raw) { return (struct lookup *)(uintptr_t)raw; }

static void dispose(struct lookup *l) {
  if (l->result) freeaddrinfo(l->result);
  if (l->done >= 0) close(l->done);
  free(l);
}

static void unlink_lookup(struct lookup *l) {
  struct lookup **at = &open_lookups;
  while (*at != l) at = &(*at)->next;
  *at = l->next;
}

static struct lookup *next_waiting(void) {
  struct lookup *l = open_lookups;
  while (l && l->state != WAITING) l = l->next;
  return l;
}

static void *run(void *unused) {
  (void)unused;
  pthread_mutex_lock(&lock);
  for (struct lookup *l; (l = next_waiting());) {
    l->state = RUNNING;
    pthread_mutex_unlock(&lock);
    struct addrinfo hints = {.ai_socktype = SOCK_STREAM};
    l->code = getaddrinfo(l->host, NULL, &hints, &l->result);
    l->system_error = errno;
    pthread_mutex_lock(&lock);
    l->state = DONE;
    unlink_lookup(l);
    if (l->users > 0) {
      vwire_event_raise(l->done);
    } else {
      abandoned--;
      dispose(l);
    }
  }
  threads--;
  pthread_mutex_unlock(&lock);
  return NULL;
}

static bool start_thread(void) {
  pthread_attr_t attr;
  pthread_t thread;
  if (pthread_attr_init(&attr) != 0) return false;
  pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
  bool started = pthread_create(&thread, &attr, run, NULL) == 0;
  pthread_attr_destroy(&attr);
  return started;
}

// Puts one more thread to work if a lookup waits for one.
static void hire(void) {
  if (next_waiting() && threads - abandoned < MAX_WANTED && threads < MAX_THREADS && start_thread()) threads++;
}

// Adds a lookup to the end of the line. NULL when there is no memory, descriptor or thread for it.
static struct lookup *add_lookup(const uint8_t *host, size_t len) {
  struct lookup *l = calloc(1, sizeof *l + len + 1);
  if (!l) return NULL;
  memcpy(l->host, host, len);
  l->done = vwire_event_new();
  if (l->done < 0) {
    dispose(l);
    return NULL;
  }
  struct lookup **end = &open_lookups;
  while (*end) end = &(*end)->next;
  *end = l;
  hire();
  // Any thread that runs will come to it in the end.
  if (threads > 0) return l;
  *end = NULL;
  dispose(l);
  return NULL;
}

// Starts looking up `host`, or joins a lookup of it that has no answer yet. Returns 0 when that is not possible.
uint64_t vwire_lookup_start(const uint8_t *host, size_t len) {
  if (memchr(host, 0, len)) return 0;
  pthread_mutex_lock(&lock);
  struct lookup *l = open_lookups;
  while (l && !(strlen(l->host) == len && memcmp(l->host, host, len) == 0)) l = l->next;
  if (!l) l = add_lookup(host, len);
  if (l && l->users++ == 0 && l->state == RUNNING) abandoned--;
  pthread_mutex_unlock(&lock);
  return (uint64_t)(uintptr_t)l;
}

// The event that is raised when the answer is there. The lookup owns it.
int32_t vwire_lookup_event(uint64_t raw) { return lookup_of(raw)->done; }

// Writes the addresses as 17-byte records: 4 or 6, then the address, padded. Returns how many there are,
// or -1 when the lookup failed. Before the event there are none.
int32_t vwire_lookup_addresses(uint64_t raw, uint8_t *out, size_t room) {
  struct lookup *l = lookup_of(raw);
  pthread_mutex_lock(&lock);
  bool done = l->state == DONE;
  pthread_mutex_unlock(&lock);
  if (!done) return 0;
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

// Gives up the caller's side. If the system is still looking, the thread frees the lookup later.
void vwire_lookup_end(uint64_t raw) {
  struct lookup *l = lookup_of(raw);
  pthread_mutex_lock(&lock);
  bool last = --l->users == 0 && l->state != RUNNING;
  if (last && l->state == WAITING) unlink_lookup(l);
  if (l->users == 0 && l->state == RUNNING) {
    abandoned++;
    hire();
  }
  pthread_mutex_unlock(&lock);
  if (last) dispose(l);
}
