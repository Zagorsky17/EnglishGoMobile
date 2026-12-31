(function (EG) {
  'use strict';
  EG.recognition = {
    async start() {
      const result = await EG.mobile.call('recognize');
      if (result?.install) {
        const error = new Error('Для распознавания нужен английский языковой пакет Android.');
        error.install = true;
        throw error;
      }
      return result;
    },
    install: () => EG.mobile.call('recognize', { install: true }),
    stop: () => EG.mobile.call('stopRecognition'),
    cancel: () => EG.mobile.call('cancelRecognition')
  };
})(window.EG);
