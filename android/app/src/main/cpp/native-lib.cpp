// 把 nodejs-mobile 的 libnode 启动到独立线程，并把 stdout/stderr 转到 logcat。
#include <jni.h>
#include <android/log.h>
#include <unistd.h>
#include <pthread.h>
#include <string>
#include <vector>

#include "node.h"

#define LOG_TAG "NODEJS-MOBILE"

static int pipe_fd[2];
static pthread_t redirect_thread;

static void* redirect_stdout_stderr(void*) {
  ssize_t read_size;
  char buffer[1024];
  while ((read_size = read(pipe_fd[0], buffer, sizeof(buffer) - 1)) > 0) {
    buffer[read_size] = '\0';
    __android_log_write(ANDROID_LOG_INFO, LOG_TAG, buffer);
  }
  return nullptr;
}

static void start_redirecting_stdout_stderr() {
  setvbuf(stdout, nullptr, _IOLBF, 0);
  setvbuf(stderr, nullptr, _IONBF, 0);
  pipe(pipe_fd);
  dup2(pipe_fd[1], STDOUT_FILENO);
  dup2(pipe_fd[1], STDERR_FILENO);
  pthread_create(&redirect_thread, nullptr, redirect_stdout_stderr, nullptr);
}

extern "C" JNIEXPORT jint JNICALL
Java_com_yesplaymusic_mobile_NodeRunner_startNode(
    JNIEnv* env, jclass /* clazz */, jobjectArray args) {
  start_redirecting_stdout_stderr();

  const jsize argc = env->GetArrayLength(args);
  std::vector<std::string> storage;
  storage.reserve(argc);
  for (jsize i = 0; i < argc; i++) {
    jstring item = static_cast<jstring>(env->GetObjectArrayElement(args, i));
    const char* chars = env->GetStringUTFChars(item, nullptr);
    storage.emplace_back(chars);
    env->ReleaseStringUTFChars(item, chars);
    env->DeleteLocalRef(item);
  }

  std::vector<char*> argv;
  argv.reserve(argc + 1);
  for (auto& item : storage) {
    argv.push_back(const_cast<char*>(item.c_str()));
  }
  argv.push_back(nullptr);

  return node::Start(argc, argv.data());
}
