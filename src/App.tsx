// App.tsx
import React, { useState, useEffect, useRef } from 'react';
import {
  Mic, MicOff, Copy, Download, Volume2, Globe, AlertCircle, BookOpen, StickyNote, Sparkles, Trash2, X, Save, Bookmark
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';

/* ------------------------------
    TypeScript: allow import.meta.env
    ------------------------------ */
declare global {
  interface ImportMetaEnv {
    VITE_DEEPSEEK_API_KEY?: string;
  }
  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
}

/* --- Web Speech API minimal types --- */
interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResultList;
  resultIndex: number;
}
interface SpeechRecognitionErrorEvent extends Event {
  error: string;
  message: string;
}
interface SpeechRecognitionWindow extends Window {
  SpeechRecognition?: any;
  webkitSpeechRecognition?: any;
}
declare const window: SpeechRecognitionWindow;

/* --- Languages list --- */
const languages = [
  { code: 'en-US', name: 'English (US)' },
  { code: 'en-GB', name: 'English (UK)' },
  { code: 'es-ES', name: 'Spanish' },
  { code: 'am-AM', name: 'Amharic' },
  { code: 'fr-FR', name: 'French' },
  { code: 'de-DE', name: 'German' },
  { code: 'it-IT', name: 'Italian' },
  { code: 'pt-PT', name: 'Portuguese' },
  { code: 'ru-RU', name: 'Russian' },
  { code: 'ja-JP', name: 'Japanese' },
  { code: 'ko-KR', name: 'Korean' },
  { code: 'zh-CN', name: 'Chinese (Simplified)' },
  { code: 'hi-IN', name: 'Hindi' },
];

interface Note {
  id: string;
  content: string;
  date: string;
  title: string;
}

function App(): JSX.Element {
  // states
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [selectedLanguage, setSelectedLanguage] = useState('en-US');
  const [isSupported, setIsSupported] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [summary, setSummary] = useState('');
  const [references, setReferences] = useState<string[]>([]);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [showNotes, setShowNotes] = useState(false);
  const [activeTab, setActiveTab] = useState('transcript');
  const [saved, setSaved] = useState(false);
  const [apiStatus, setApiStatus] = useState<'unknown' | 'checking' | 'available' | 'unavailable'>('unknown');

  const recognitionRef = useRef<any | null>(null);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);

  // per-note copied feedback (store id of last-copied note)
  const [copiedNoteId, setCopiedNoteId] = useState<string | null>(null);

  // Use Vite env variable
  const DEEPSEEK_API_KEY = import.meta.env.VITE_DEEPSEEK_API_KEY ?? '<YOUR_DEEPSEEK_KEY_HERE>';

  const platform = Capacitor.getPlatform();
  const isNative = platform !== 'web';

  useEffect(() => {
    // Load saved notes
    const savedNotes = localStorage.getItem('voiceNotes');
    if (savedNotes) {
      try {
        setNotes(JSON.parse(savedNotes));
      } catch (e) {
        console.error('Failed to parse saved notes:', e);
        setNotes([]);
      }
    }

    // Check DeepSeek API status
    checkApiStatus();

    // Init recognition
    const init = async () => {
      if (isNative) {
        // Native: optimistic support (plugin will handle errors/permissions)
        try {
          const availableFn = (SpeechRecognition as any)?.isRecognitionAvailable ?? (SpeechRecognition as any)?.isAvailable;
          if (availableFn && typeof availableFn === 'function') {
            const res = await availableFn();
            const available = typeof res === 'boolean' ? res : (res?.available ?? true);
            setIsSupported(Boolean(available));
          } else {
            setIsSupported(true);
          }
        } catch (e) {
          console.warn('Native speech check failed', e);
          setIsSupported(true);
        }
      } else {
        // Web fallback
        const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (SpeechRecognitionCtor) {
          setIsSupported(true);
          recognitionRef.current = new SpeechRecognitionCtor();
          const recognition = recognitionRef.current;
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.lang = selectedLanguage;

          recognition.onstart = () => { setIsListening(true); setError(''); };
          recognition.onend = () => { setIsListening(false); setInterimTranscript(''); };
          recognition.onresult = (event: SpeechRecognitionEvent) => {
            let interim = '';
            let final = '';
            for (let i = event.resultIndex; i < event.results.length; i++) {
              const result = event.results[i];
              if (result.isFinal) final += (result[0]?.transcript ?? '');
              else interim += (result[0]?.transcript ?? '');
            }
            setInterimTranscript(interim);
            if (final) setTranscript(prev => prev + final + ' ');
          };
          recognition.onerror = (ev: SpeechRecognitionErrorEvent) => {
            setError(`Error: ${ev.error || ev.message || 'Speech error'}`);
            setIsListening(false);
          };
        } else {
          setIsSupported(false);
        }
      }
    };

    init();

    return () => {
      // cleanup web
      if (!isNative && recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch (e) {}
        recognitionRef.current = null;
      }
      // cleanup native listeners if plugin supports removal
      try {
        if (isNative && (SpeechRecognition as any)?.removeAllListeners) {
          (SpeechRecognition as any).removeAllListeners();
        }
      } catch (e) { /* ignore */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // update web recognition language when selection changes
  useEffect(() => {
    if (!isNative && recognitionRef.current && !isListening) {
      try { recognitionRef.current.lang = selectedLanguage; } catch (e) { /* ignore */ }
    }
  }, [selectedLanguage, isNative, isListening]);

  const checkApiStatus = async () => {
    setApiStatus('checking');
    try {
      const resp = await fetch('https://api.deepseek.com/v1/models', {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });
      setApiStatus(resp.ok ? 'available' : 'unavailable');
    } catch (err) {
      console.error('API check failed', err);
      setApiStatus('unavailable');
    }
  };

  const startListening = async () => {
    setError('');
    
    if (isNative) {
      try {
        const checkPerms = (SpeechRecognition as any).checkPermissions;
        const reqPerms = (SpeechRecognition as any).requestPermissions;

        // Check if permissions are already granted
        if (checkPerms) {
          const checkResult = await checkPerms();
          if (checkResult?.microphone === 'denied' || checkResult?.speechRecognition === 'denied') {
            setError('Microphone permission is required. Please grant access in app settings.');
            return;
          }
        }
        
        // If not granted, request them
        if (reqPerms) {
          const permResult = await reqPerms();
          if (permResult?.microphone !== 'granted' && permResult?.speechRecognition !== 'granted') {
            setError('Microphone permission was not granted. Cannot start recognition.');
            return;
          }
        }

        // Add event listeners (remove old ones first to prevent duplicates)
        if ((SpeechRecognition as any).removeAllListeners) await (SpeechRecognition as any).removeAllListeners();
        
        await (SpeechRecognition as any).addListener('partialResults', (ev: any) => {
          const part = ev?.value ?? ev?.text ?? (Array.isArray(ev?.matches) ? ev.matches.join(' ') : '');
          setInterimTranscript(String(part ?? ''));
        });
        
        await (SpeechRecognition as any).addListener('result', (ev: any) => {
          const finalText = ev?.value ?? ev?.text ?? (Array.isArray(ev?.matches) ? ev.matches.join(' ') : '');
          if (finalText) setTranscript(prev => prev + finalText + ' ');
          setInterimTranscript('');
        });

        await (SpeechRecognition as any).addListener('error', (ev: any) => {
          setError(ev?.message || 'Native speech recognition error');
          setIsListening(false);
        });

        // Start the native recognition service
        await (SpeechRecognition as any).start({
          language: selectedLanguage,
          partialResults: true,
          popup: false // Prevents the pop-up on Android, which can interfere
        });
        
        setIsListening(true);
        
      } catch (err: any) {
        console.error('Native start error', err);
        setError(String(err?.message ?? err) || 'Failed to start native speech recognition. Check permissions.');
        setIsListening(false);
      }
    } else {
      // Web fallback
      try {
        if (recognitionRef.current && !isListening) {
          recognitionRef.current.lang = selectedLanguage;
          recognitionRef.current.start();
        }
      } catch (webErr) {
        console.error('Web start error', webErr);
        setError('Failed to start web speech recognition (maybe permission not granted).');
      }
    }
  };


  const stopListening = async () => {
    console.log('Attempting to stop listening...');
    if (isNative) {
      try {
        // Use a more robust check for the stop method
        if (SpeechRecognition && typeof SpeechRecognition.stop === 'function') {
          console.log('Stopping native recognition...');
          await SpeechRecognition.stop();
        } else {
          console.warn('Native stop method not found or not a function.');
        }

        // Always attempt to remove listeners to prevent duplicates
        if (SpeechRecognition && typeof SpeechRecognition.removeAllListeners === 'function') {
          console.log('Removing native listeners...');
          await SpeechRecognition.removeAllListeners();
        }

      } catch (err) {
        console.warn('Native stop error', err);
        // You might want to handle specific errors here
      } finally {
        setIsListening(false);
        setInterimTranscript('');
        console.log('Native listening stopped and states reset.');
      }
    } else {
      if (recognitionRef.current && isListening) {
        try { 
          recognitionRef.current.stop(); 
          console.log('Web recognition stopped.');
        } catch (e) {
          console.warn('Web stop error', e);
        }
        setIsListening(false);
        setInterimTranscript('');
      }
    }
  };

  const toggleListening = async () => {
    console.log(`Toggling listening. Current state: ${isListening}`);
    if (isListening) {
      await stopListening();
    } else {
      await startListening();
    }
  };


  // Helpers: copy, download, summary, notes
  const clearTranscript = () => {
    setTranscript('');
    setInterimTranscript('');
    setSummary('');
    setReferences([]);
  };

  const copyToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(transcript);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      setError('Failed to copy to clipboard');
    }
  };

  const copyNote = async (note: Note) => {
    try {
      await navigator.clipboard.writeText(note.content);
      setCopiedNoteId(note.id);
      // also set global copied for small UI reuse (optional)
      setCopied(true);
      setTimeout(() => {
        setCopiedNoteId(null);
        setCopied(false);
      }, 1800);
    } catch (err) {
      setError('Failed to copy note to clipboard');
    }
  };

  const downloadTranscript = () => {
    const element = document.createElement('a');
    const file = new Blob([transcript], { type: 'text/plain' });
    element.href = URL.createObjectURL(file);
    element.download = 'transcript.txt';
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };

  const summarizeText = async () => {
    if (!transcript.trim()) return;
    setIsSummarizing(true);
    setError('');
    try {
      const response = await fetch('https://api.deepseek.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${DEEPSEEK_API_KEY}`
        },
        body: JSON.stringify({
          model: 'deepseek-chat',
          messages: [
            { role: 'system', content: 'You are a helpful assistant that summarizes text and provides 3 relevant reference sources. Always respond with a summary followed by "References:" and then 3 bullet points with plausible reference URLs.' },
            { role: 'user', content: `Please summarize the following text and suggest 3 references:\n\n${transcript}` }
          ],
          temperature: 0.7,
          max_tokens: 500
        })
      });

      if (!response.ok) {
        if (response.status === 401) throw new Error('Authentication failed. Please check your API key.');
        throw new Error(`API error: ${response.status}`);
      }

      const data = await response.json();
      const result = data.choices?.[0]?.message?.content ?? data?.result ?? '';
      const referencesIndex = result.indexOf('References:');
      if (referencesIndex !== -1) {
        const summaryText = result.substring(0, referencesIndex).trim();
        const referencesText = result.substring(referencesIndex + 'References:'.length).trim();
        const refList = referencesText.split('\n').filter(ref => ref.trim()).map(ref => ref.replace(/^[-*]\s*/, '').trim());
        setSummary(summaryText);
        setReferences(refList);
      } else {
        setSummary(result);
        setReferences([]);
      }
      setActiveTab('summary');
    } catch (err: any) {
      setError(err.message || 'Failed to generate summary. Please try again.');
      console.error('Summarization error:', err);
      // fallback
      if (transcript.length > 200) {
        const fallbackSummary = transcript.slice(0, 200) + '...';
        setSummary(`Summary (offline): ${fallbackSummary}`);
        setReferences([
          'https://example.com/reference1',
          'https://example.com/reference2',
          'https://example.com/reference3'
        ]);
        setActiveTab('summary');
      }
    } finally {
      setIsSummarizing(false);
    }
  };

  const saveNote = () => {
    if (!transcript.trim()) return;
    const newNote: Note = {
      id: Date.now().toString(),
      content: transcript,
      date: new Date().toLocaleDateString(),
      title: `Note ${notes.length + 1}`
    };
    const updatedNotes = [...notes, newNote];
    setNotes(updatedNotes);
    try {
      localStorage.setItem('voiceNotes', JSON.stringify(updatedNotes));
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError('Failed to save note. Local storage might be full.');
    }
  };

  const deleteNote = (id: string) => {
    const updatedNotes = notes.filter(note => note.id !== id);
    setNotes(updatedNotes);
    try { localStorage.setItem('voiceNotes', JSON.stringify(updatedNotes)); } catch (e) { setError('Failed to delete note.'); }
  };

  const loadNote = (content: string) => {
    setTranscript(content);
    setActiveTab('transcript');
    setShowNotes(false);
  };

  const fullText = transcript + (interimTranscript ? (' ' + interimTranscript) : '');

  // UI
  if (!isSupported) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 via-white to-emerald-50 flex items-center justify-center p-4">
        <div className="bg-white/80 backdrop-blur-sm rounded-2xl shadow-xl p-8 max-w-md text-center">
          <AlertCircle className="w-16 h-16 text-red-500 mx-auto mb-4" />
          <h2 className="text-2xl font-bold text-gray-800 mb-4">Speech Recognition Not Supported</h2>
          <p className="text-gray-600">
            Speech recognition is not available on this platform. For the best experience use Chrome desktop or the native app (Android/iOS).
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 via-white to-emerald-50 p-4 md:p-6">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="text-center mb-6 pt-4 md:pt-8">
          <div className="flex items-center justify-center gap-3 mb-3">
            <div className="relative">
              <Volume2 className="w-8 h-8 text-blue-600" />
              <Sparkles className="w-4 h-4 text-yellow-500 absolute -top-1 -right-1" />
            </div>
            <h1 className="text-3xl md:text-4xl font-bold bg-gradient-to-r from-blue-600 to-emerald-600 bg-clip-text text-transparent">
              Voice Notes Pro
            </h1>
          </div>
          <p className="text-gray-600 text-sm md:text-lg">
            Speak naturally and transform your speech into organized notes with AI
          </p>

          <div className="mt-2 flex justify-center items-center">
            <div className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium ${
              apiStatus === 'available' ? 'bg-green-100 text-green-800' :
              apiStatus === 'unavailable' ? 'bg-red-100 text-red-800' :
              apiStatus === 'checking' ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-800'
            }`}>
              <div className={`w-2 h-2 rounded-full ${
                apiStatus === 'available' ? 'bg-green-500' :
                apiStatus === 'unavailable' ? 'bg-red-500' :
                apiStatus === 'checking' ? 'bg-blue-500 animate-pulse' : 'bg-gray-500'
              }`}></div>
              {apiStatus === 'available' ? 'AI Online' : apiStatus === 'unavailable' ? 'AI Offline' : apiStatus === 'checking' ? 'Checking AI...' : 'AI Status Unknown'}
            </div>
          </div>
        </div>

        {/* Main Card */}
        <div className="bg-white/80 backdrop-blur-sm rounded-3xl shadow-xl p-5 md:p-8 mb-6">
          {/* Language Selector and Notes Button */}
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6">
            <div className="flex items-center gap-3">
              <Globe className="w-5 h-5 text-gray-500" />
              <select
                value={selectedLanguage}
                onChange={(e) => setSelectedLanguage(e.target.value)}
                className="bg-white/50 border border-gray-200 rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm md:text-base"
                disabled={isListening}
              >
                {languages.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => setShowNotes(!showNotes)}
                className="flex items-center gap-2 px-4 py-2 bg-violet-500 hover:bg-violet-600 text-white rounded-lg transition-colors duration-200 text-sm"
              >
                <BookOpen className="w-4 h-4" />
                {showNotes ? 'Hide Notes' : 'My Notes'}
              </button>
            </div>
          </div>

          {/* Notes Panel */}
          {showNotes && (
            <div className="mb-6 bg-blue-50 rounded-xl p-4 border border-blue-100">
              <div className="flex justify-between items-center mb-3">
                <h3 className="font-semibold text-blue-800">Saved Notes</h3>
                <button onClick={() => setShowNotes(false)} className="text-blue-500">
                  <X className="w-5 h-5" />
                </button>
              </div>

              {notes.length === 0 ? (
                <p className="text-gray-500 text-center py-4">No notes yet. Start by recording something!</p>
              ) : (
                <div className="grid gap-3 max-h-60 overflow-y-auto">
                  {notes.map((note) => (
                    <div key={note.id} className="bg-white rounded-lg p-3 border border-gray-200 flex justify-between items-start">
                      <div className="flex-1 pr-3">
                        <h4 className="font-medium text-gray-800">{note.title}</h4>
                        <p className="text-gray-600 text-sm mt-1 line-clamp-2">{note.content}</p>
                        <span className="text-xs text-gray-400">{note.date}</span>
                      </div>

                      {/* Buttons: Copy | Load | Delete */}
                      <div className="flex flex-col items-center gap-2">
                        <button
                          onClick={() => copyNote(note)}
                          className="flex items-center gap-1 px-3 py-1 bg-blue-50 hover:bg-blue-100 text-blue-600 rounded-md text-xs"
                          aria-label={`Copy ${note.title}`}
                        >
                          <Copy className="w-4 h-4" />
                          <span>{copiedNoteId === note.id ? 'Copied!' : 'Copy'}</span>
                        </button>

                        <div className="flex gap-2 mt-1">
                          <button
                            onClick={() => loadNote(note.content)}
                            className="text-blue-500 hover:text-blue-700"
                            title="Load this note"
                          >
                            <Bookmark className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => deleteNote(note.id)}
                            className="text-red-500 hover:text-red-700"
                            title="Delete this note"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Microphone Button */}
          <div className="flex justify-center mb-6 md:mb-8">
            <button
              onClick={toggleListening}
              className={`relative w-20 h-20 md:w-24 md:h-24 rounded-full flex items-center justify-center transition-all duration-300 transform hover:scale-105 ${
                isListening
                  ? 'bg-red-500 hover:bg-red-600 shadow-lg shadow-red-200 animate-pulse'
                  : 'bg-blue-500 hover:bg-blue-600 shadow-lg shadow-blue-200'
              }`}
            >
              {isListening ? (
                <MicOff className="w-8 h-8 md:w-10 md:h-10 text-white" />
              ) : (
                <Mic className="w-8 h-8 md:w-10 md:h-10 text-white" />
              )}

              {isListening && (
                <div className="absolute inset-0 rounded-full border-4 border-red-300 animate-ping"></div>
              )}
            </button>
          </div>

          {/* Status */}
          <div className="text-center mb-6">
            <span
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium ${
                isListening
                  ? 'bg-red-100 text-red-700'
                  : 'bg-gray-100 text-gray-700'
              }`}
            >
              <div
                className={`w-2 h-2 rounded-full ${
                  isListening ? 'bg-red-500 animate-pulse' : 'bg-gray-400'
                }`}
              ></div>
              {isListening ? 'Listening...' : 'Click microphone to start'}
            </span>
          </div>

          {/* Error */}
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-6">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-5 h-5 text-red-500" />
                <span className="text-red-700">{error}</span>
              </div>
            </div>
          )}

          {/* Tabs */}
          <div className="flex border-b border-gray-200 mb-6">
            <button
              className={`py-2 px-4 font-medium text-sm md:text-base ${activeTab === 'transcript' ? 'text-blue-600 border-b-2 border-blue-500' : 'text-gray-500'}`}
              onClick={() => setActiveTab('transcript')}
            >
              Transcript
            </button>
            <button
              className={`py-2 px-4 font-medium text-sm md:text-base ${activeTab === 'summary' ? 'text-blue-600 border-b-2 border-blue-500' : 'text-gray-500'}`}
              onClick={() => setActiveTab('summary')}
              disabled={!summary}
            >
              AI Summary
            </button>
          </div>

          {/* Transcript / Summary */}
          <div className="mb-6">
            {activeTab === 'transcript' ? (
              <>
                <label className="block text-sm font-medium text-gray-700 mb-2">Transcript</label>
                <div className="relative">
                  <textarea
                    ref={textAreaRef}
                    value={fullText}
                    onChange={(e) => setTranscript(e.target.value)}
                    placeholder="Your speech will appear here..."
                    className="w-full h-64 p-4 border border-gray-200 rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent bg-white/50 text-sm md:text-base"
                  />
                  {interimTranscript && (
                    <div className="absolute bottom-4 right-4 text-gray-400 text-sm italic">
                      {interimTranscript}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="bg-blue-50 rounded-xl p-4 md:p-6">
                <h3 className="font-semibold text-blue-800 mb-3 flex items-center gap-2">
                  <Sparkles className="w-5 h-5" />
                  AI Summary
                </h3>
                <div className="text-gray-700 mb-2 whitespace-pre-wrap">{summary}</div>

                {references.length > 0 && (
                  <>
                    <h4 className="font-medium text-blue-800 mt-4 mb-2">References:</h4>
                    <ul className="list-disc list-inside text-sm text-gray-600 space-y-1">
                      {references.map((ref, index) => (
                        <li key={index}>{ref}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap gap-3 justify-center">
            <button
              onClick={copyToClipboard}
              disabled={!transcript.trim()}
              className="flex items-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 disabled:bg-gray-300 disabled:cursor-not-allowed text-white rounded-lg transition-colors duration-200 text-sm"
            >
              <Copy className="w-4 h-4" />
              {copied ? 'Copied!' : 'Copy'}
            </button>

            <button
              onClick={downloadTranscript}
              disabled={!transcript.trim()}
              className="flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:bg-gray-300 disabled:cursor-not-allowed text-white rounded-lg transition-colors duration-200 text-sm"
            >
              <Download className="w-4 h-4" />
              Download
            </button>

            <button
              onClick={summarizeText}
              disabled={!transcript.trim() || isSummarizing || apiStatus === 'unavailable'}
              className="flex items-center gap-2 px-4 py-2 bg-purple-500 hover:bg-purple-600 disabled:bg-gray-300 disabled:cursor-not-allowed text-white rounded-lg transition-colors duration-200 text-sm"
            >
              <Sparkles className="w-4 h-4" />
              {isSummarizing ? 'Summarizing...' : 'Summarize'}
            </button>

            <button
              onClick={saveNote}
              disabled={!transcript.trim()}
              className="flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 disabled:bg-gray-300 disabled:cursor-not-allowed text-white rounded-lg transition-colors duration-200 text-sm"
            >
              <Save className="w-4 h-4" />
              {saved ? 'Saved!' : 'Save Note'}
            </button>

            <button
              onClick={clearTranscript}
              disabled={!transcript.trim() && !interimTranscript.trim()}
              className="px-4 py-2 bg-gray-500 hover:bg-gray-600 disabled:bg-gray-300 disabled:cursor-not-allowed text-white rounded-lg transition-colors duration-200 text-sm"
            >
              Clear
            </button>
          </div>
        </div>

        {/* Features */}
        <div className="grid md:grid-cols-3 gap-4 md:gap-6 mb-8">
          <div className="bg-white/60 backdrop-blur-sm rounded-xl p-4 md:p-6 text-center">
            <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center mx-auto mb-3">
              <Mic className="w-5 h-5 text-blue-600" />
            </div>
            <h3 className="font-semibold text-gray-800 mb-2 text-sm md:text-base">Real-Time Recognition</h3>
            <p className="text-gray-600 text-xs md:text-sm">Instant speech-to-text conversion as you speak</p>
          </div>

          <div className="bg-white/60 backdrop-blur-sm rounded-xl p-4 md:p-6 text-center">
            <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center mx-auto mb-3">
              <Sparkles className="w-5 h-5 text-emerald-600" />
            </div>
            <h3 className="font-semibold text-gray-800 mb-2 text-sm md:text-base">AI-Powered Summary</h3>
            <p className="text-gray-600 text-xs md:text-sm">Get intelligent summaries and references</p>
          </div>

          <div className="bg-white/60 backdrop-blur-sm rounded-xl p-4 md:p-6 text-center">
            <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center mx-auto mb-3">
              <StickyNote className="w-5 h-5 text-purple-600" />
            </div>
            <h3 className="font-semibold text-gray-800 mb-2 text-sm md:text-base">Note Management</h3>
            <p className="text-gray-600 text-xs md:text-sm">Save, organize, and access your notes anytime</p>
          </div>
        </div>

        {/* Footer */}
        <div className="text-center text-gray-500 text-xs md:text-sm">
          <p>🔒 Privacy-first: Your notes are saved only on your device</p>
        </div>
      </div>
    </div>
  );
}

export default App;