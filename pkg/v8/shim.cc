// The C interface Blood uses to drive V8. Each function does one V8 step and nothing else.
//
// A `Ref` is a V8 local handle passed as one machine word. It is valid only while the handle scope
// it was made in is open, and 0 means "empty". Callers keep an isolate on one thread at a time; only
// the functions marked "any thread" may be called from another.
#include <libplatform/libplatform.h>
#include <v8.h>

#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <mutex>
#include <new>

namespace {

using Ref = uintptr_t;

template <class T>
Ref ref(v8::Local<T> local) {
  static_assert(sizeof(local) == sizeof(Ref));
  Ref out;
  std::memcpy(&out, &local, sizeof(out));
  return out;
}

template <class T>
Ref ref(v8::MaybeLocal<T> maybe) {
  v8::Local<T> local;
  return maybe.ToLocal(&local) ? ref(local) : 0;
}

template <class T>
v8::Local<T> local(Ref r) {
  v8::Local<T> out;
  std::memcpy(&out, &r, sizeof(r));
  return out;
}

v8::Local<v8::Value> value(Ref r) { return local<v8::Value>(r); }

// What the isolate carries for its embedder. Slot 0 is free for embedders; Node is not in this
// process, only its library.
struct Host {
  std::unique_ptr<v8::ArrayBuffer::Allocator> allocator;
  // The limit to go back to after the heap limit stopped a script, or 0.
  size_t restore_limit = 0;
};

constexpr size_t kRecoveryHeadroom = 64u << 20;

Host* host(v8::Isolate* iso) { return static_cast<Host*>(iso->GetData(0)); }

// Stops the script instead of letting V8 abort the process, and gives it room to unwind.
size_t near_heap_limit(void* data, size_t current, size_t) {
  auto* iso = static_cast<v8::Isolate*>(data);
  if (!host(iso)->restore_limit) host(iso)->restore_limit = current;
  iso->TerminateExecution();
  return current + kRecoveryHeadroom;
}

// What Blood implements. `info` is valid only during the call.
using Callback = void (*)(uint64_t info, uint64_t data);

void trampoline(const v8::FunctionCallbackInfo<v8::Value>& info) {
  auto pair = info.Data().As<v8::Array>();
  auto ctx = info.GetIsolate()->GetCurrentContext();
  auto word = [&](uint32_t i) {
    return pair->Get(ctx, i).ToLocalChecked().As<v8::BigInt>()->Uint64Value();
  };
  reinterpret_cast<Callback>(word(0))(reinterpret_cast<uint64_t>(&info), word(1));
}

const v8::FunctionCallbackInfo<v8::Value>& call(uint64_t info) {
  return *reinterpret_cast<const v8::FunctionCallbackInfo<v8::Value>*>(info);
}

struct alignas(v8::HandleScope) ScopeSlot {
  unsigned char bytes[sizeof(v8::HandleScope)];
};

}  // namespace

extern "C" {

const char* bv8_version() { return v8::V8::GetVersion(); }

// Starts V8 once per process. Later calls do nothing.
void bv8_init(int32_t threads) {
  static std::once_flag once;
  std::call_once(once, [threads] {
    // V8 13.6 can drop the interrupt check from a loop it optimizes while the loop runs. Nothing can
    // then stop a page such as `while (true) keep.push(new Array(1000).fill(1.5))`: not a watchdog,
    // and not the heap limit. This costs speed only in one call that loops for a very long time.
    // Test it again on every V8 upgrade ("endless scripts of every shape can be stopped").
    v8::V8::SetFlagsFromString("--no-use-osr");
    // V8 cannot be restarted, so its platform lives as long as the process.
    v8::V8::InitializePlatform(v8::platform::NewDefaultPlatform(threads).release());
    v8::V8::Initialize();
  });
}

// `max_heap_bytes` of 0 keeps V8's own limit.
v8::Isolate* bv8_isolate_new(uint64_t max_heap_bytes) {
  auto* h = new Host;
  h->allocator.reset(v8::ArrayBuffer::Allocator::NewDefaultAllocator());
  v8::Isolate::CreateParams params;
  params.array_buffer_allocator = h->allocator.get();
  if (max_heap_bytes) params.constraints.ConfigureDefaultsFromHeapSize(0, max_heap_bytes);
  auto* iso = v8::Isolate::New(params);
  iso->SetData(0, h);
  iso->SetMicrotasksPolicy(v8::MicrotasksPolicy::kExplicit);
  iso->AddNearHeapLimitCallback(near_heap_limit, iso);
  iso->Enter();
  return iso;
}

void bv8_isolate_free(v8::Isolate* iso) {
  Host* h = host(iso);
  iso->Exit();
  iso->Dispose();
  delete h;
}

// Any thread.
void bv8_terminate(v8::Isolate* iso) { iso->TerminateExecution(); }
void bv8_cancel_terminate(v8::Isolate* iso) { iso->CancelTerminateExecution(); }

// Whether the heap limit stopped a script since the last call. Puts the original limit back.
bool bv8_take_heap_limit_hit(v8::Isolate* iso) {
  size_t limit = host(iso)->restore_limit;
  if (!limit) return false;
  host(iso)->restore_limit = 0;
  iso->RemoveNearHeapLimitCallback(near_heap_limit, limit);
  iso->AddNearHeapLimitCallback(near_heap_limit, iso);
  return true;
}

ScopeSlot* bv8_scope_open(v8::Isolate* iso) {
  auto* slot = new ScopeSlot;
  ::new (static_cast<void*>(slot)) v8::HandleScope(iso);
  return slot;
}

void bv8_scope_close(ScopeSlot* slot) {
  std::launder(reinterpret_cast<v8::HandleScope*>(slot))->~HandleScope();
  delete slot;
}

Ref bv8_context_new(v8::Isolate* iso) { return ref(v8::Context::New(iso)); }
void bv8_context_enter(Ref ctx) { local<v8::Context>(ctx)->Enter(); }
void bv8_context_exit(Ref ctx) { local<v8::Context>(ctx)->Exit(); }
Ref bv8_context_global(Ref ctx) { return ref(local<v8::Context>(ctx)->Global()); }
Ref bv8_current_context(v8::Isolate* iso) { return ref(iso->GetCurrentContext()); }

// Compiles and runs a script. Returns 0 with its value, 1 with the exception, or 2 when it was
// terminated.
int32_t bv8_run(v8::Isolate* iso, Ref ctx, Ref source, Ref name, bool compile_only, Ref* out) {
  auto context = local<v8::Context>(ctx);
  v8::TryCatch tried(iso);
  v8::ScriptOrigin origin(value(name));
  v8::Local<v8::Script> script;
  v8::Local<v8::Value> result;
  if (v8::Script::Compile(context, local<v8::String>(source), &origin).ToLocal(&script)) {
    if (compile_only) {
      *out = ref(v8::Undefined(iso));
      return 0;
    }
    if (script->Run(context).ToLocal(&result)) {
      *out = ref(result);
      return 0;
    }
  }
  if (tried.HasTerminated()) {
    *out = 0;
    return 2;
  }
  *out = ref(tried.Exception());
  return 1;
}

// Calls a function. The result codes are those of `bv8_run`.
int32_t bv8_call(v8::Isolate* iso, Ref ctx, Ref function, Ref self, const Ref* args, size_t count, Ref* out) {
  v8::TryCatch tried(iso);
  auto* argv = const_cast<v8::Local<v8::Value>*>(reinterpret_cast<const v8::Local<v8::Value>*>(args));
  v8::Local<v8::Value> result;
  if (local<v8::Function>(function)->Call(local<v8::Context>(ctx), value(self), static_cast<int>(count), argv).ToLocal(&result)) {
    *out = ref(result);
    return 0;
  }
  if (tried.HasTerminated()) {
    *out = 0;
    return 2;
  }
  *out = ref(tried.Exception());
  return 1;
}

void bv8_run_microtasks(v8::Isolate* iso) { iso->PerformMicrotaskCheckpoint(); }

Ref bv8_undefined(v8::Isolate* iso) { return ref(v8::Undefined(iso)); }
Ref bv8_null(v8::Isolate* iso) { return ref(v8::Null(iso)); }
Ref bv8_bool(v8::Isolate* iso, bool v) { return ref(v8::Boolean::New(iso, v)); }
Ref bv8_number(v8::Isolate* iso, double v) { return ref(v8::Number::New(iso, v)); }

// 0 when the text is longer than V8 allows.
Ref bv8_string(v8::Isolate* iso, const char* utf8, size_t len) {
  if (len > static_cast<size_t>(v8::String::kMaxLength)) return 0;
  return ref(v8::String::NewFromUtf8(iso, utf8, v8::NewStringType::kNormal, static_cast<int>(len)));
}

Ref bv8_object(v8::Isolate* iso) { return ref(v8::Object::New(iso)); }

// 0 undefined, 1 null, 2 boolean, 3 number, 4 string, 5 function, 6 array, 7 other object, 8 the rest.
int32_t bv8_kind(Ref r) {
  auto v = value(r);
  if (v->IsUndefined()) return 0;
  if (v->IsNull()) return 1;
  if (v->IsBoolean()) return 2;
  if (v->IsNumber()) return 3;
  if (v->IsString()) return 4;
  if (v->IsFunction()) return 5;
  if (v->IsArray()) return 6;
  return v->IsObject() ? 7 : 8;
}

bool bv8_is_true(v8::Isolate* iso, Ref r) { return value(r)->BooleanValue(iso); }

// The value of a number primitive. Runs no script, unlike a conversion.
double bv8_number_of(Ref r) { return value(r).As<v8::Number>()->Value(); }

// `String(value)`, or 0 when the conversion threw. The exception is swallowed.
Ref bv8_to_string(v8::Isolate* iso, Ref ctx, Ref r) {
  v8::TryCatch tried(iso);
  return ref(value(r)->ToString(local<v8::Context>(ctx)));
}

size_t bv8_string_len(v8::Isolate* iso, Ref r) { return local<v8::String>(r)->Utf8LengthV2(iso); }

// Writes UTF-8 with lone surrogates replaced, and returns the bytes written.
size_t bv8_string_write(v8::Isolate* iso, Ref r, char* out, size_t cap) {
  return local<v8::String>(r)->WriteUtf8V2(iso, out, cap, v8::String::WriteFlags::kReplaceInvalidUtf8);
}

// 0 when a getter threw.
Ref bv8_get(v8::Isolate* iso, Ref ctx, Ref object, Ref key) {
  v8::TryCatch tried(iso);
  return ref(local<v8::Object>(object)->Get(local<v8::Context>(ctx), value(key)));
}

bool bv8_set(v8::Isolate* iso, Ref ctx, Ref object, Ref key, Ref v) {
  v8::TryCatch tried(iso);
  return local<v8::Object>(object)->Set(local<v8::Context>(ctx), value(key), value(v)).FromMaybe(false);
}

// A function that calls back into Blood with `data`.
Ref bv8_function(v8::Isolate* iso, Ref ctx, Callback callback, uint64_t data) {
  v8::Local<v8::Value> words[] = {
      v8::BigInt::NewFromUnsigned(iso, reinterpret_cast<uint64_t>(callback)),
      v8::BigInt::NewFromUnsigned(iso, data),
  };
  return ref(v8::Function::New(local<v8::Context>(ctx), trampoline, v8::Array::New(iso, words, 2)));
}

v8::Isolate* bv8_info_isolate(uint64_t info) { return call(info).GetIsolate(); }
int32_t bv8_info_len(uint64_t info) { return call(info).Length(); }
Ref bv8_info_arg(uint64_t info, int32_t i) { return ref(call(info)[i]); }
Ref bv8_info_this(uint64_t info) { return ref(call(info).This()); }
void bv8_info_return(uint64_t info, Ref v) { call(info).GetReturnValue().Set(value(v)); }

// Throws from inside a callback. The script sees it once the callback returns.
void bv8_throw_type_error(v8::Isolate* iso, Ref message) {
  iso->ThrowException(v8::Exception::TypeError(local<v8::String>(message)));
}

// A handle that outlives its scope, until `bv8_global_free`.
v8::Global<v8::Value>* bv8_global_new(v8::Isolate* iso, Ref r) { return new v8::Global<v8::Value>(iso, value(r)); }
Ref bv8_global_get(v8::Isolate* iso, v8::Global<v8::Value>* g) { return ref(g->Get(iso)); }
void bv8_global_free(v8::Global<v8::Value>* g) { delete g; }

uint64_t bv8_used_heap(v8::Isolate* iso) {
  v8::HeapStatistics stats;
  iso->GetHeapStatistics(&stats);
  return stats.used_heap_size();
}

}  // extern "C"
