// react-native-video-trim is the iOS merge engine only. Android merges with the local Media3
// module (modules/video-compose), so the library and its FFmpegKit binaries aren't linked there
// (ADR-030).
module.exports = {
  dependencies: {
    'react-native-video-trim': {
      platforms: {
        android: null,
      },
    },
  },
};
