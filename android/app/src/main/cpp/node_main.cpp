// The `node` command for Android: Node.js comes as a library (libnode.so), and this starts it. It is built as
// libtsps_node.so because an app may only run programs from its native library folder.
#include <malloc.h>
#include <unistd.h>

namespace node {
int Start(int argc, char* argv[]);
}

int main(int argc, char* argv[]) {
#if defined(__aarch64__) && defined(M_BIONIC_SET_HEAP_TAGGING_LEVEL)
    // Android 11 and later tag heap pointers; JavaScript engines keep their own bits there.
    mallopt(M_BIONIC_SET_HEAP_TAGGING_LEVEL, M_HEAP_TAGGING_LEVEL_NONE);
#endif
    // node::Start tidies up after itself; running this library's own exit handlers after that can crash.
    _exit(node::Start(argc, argv));
}
